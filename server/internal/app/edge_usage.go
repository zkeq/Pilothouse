package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os/exec"
	"regexp"
	"sort"
	"time"
)

var edgeZone = regexp.MustCompile(`^zone-[a-zA-Z0-9-]+$`)

func init() {
	usageAdapters["edgeone"] = usageAdapter{
		kinds: []string{"cdn", "frontend", "domain"}, ranges: []string{"today", "yesterday", "7d"},
		metrics: []DetailMetric{{"traffic", "出站流量", "B", "sum"}, {"bandwidth", "峰值带宽", "bps", "max"}, {"request", "请求数", "次", "sum"}, {"inbound", "入站流量", "B", "sum"}},
		fetch: func(ctx context.Context, target cdnTarget, period string, now time.Time) (cdnUsage, error) {
			return fetchEdgeUsage(ctx, target, period, now, edgeStat)
		},
	}
}

// Scope each query to a single domain, including Pages sites that share a zone.
func edgeStat(ctx context.Context, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, "tccli", args...).Output()
}

func fetchEdgeUsage(ctx context.Context, target cdnTarget, period string, now time.Time, fetch func(context.Context, ...string) ([]byte, error)) (cdnUsage, error) {
	local := now.In(time.FixedZone("UTC+8", 8*3600))
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, local.Location())
	start, end := midnight, midnight.AddDate(0, 0, 1)
	step, interval := int64(300), "5min"
	switch period {
	case "", "today":
	case "yesterday":
		start, end = midnight.AddDate(0, 0, -1), midnight
	case "7d":
		start, step, interval = midnight.AddDate(0, 0, -6), 3600, "hour"
	default:
		return cdnUsage{}, badRequest("EdgeOne 用量支持 today、yesterday 或 7d")
	}
	usage := cdnUsage{Domain: target.domain, Start: start.Unix(), End: end.Unix(), Step: step, FetchedAt: now.Unix(), Series: map[string]cdnSeries{}}
	until := min(end.Unix(), now.Unix()/step*step)
	if until <= start.Unix() {
		return usage, nil
	}
	filters, _ := json.Marshal([]map[string]any{{"Key": "domain", "Operator": "equals", "Value": []string{target.domain}}})
	args := []string{"teo", "DescribeTimingL7AnalysisData", "--region", "ap-guangzhou",
		"--StartTime", start.UTC().Format(time.RFC3339), "--EndTime", time.Unix(until, 0).UTC().Format(time.RFC3339),
		"--MetricNames", `["l7Flow_outFlux","l7Flow_request","l7Flow_outBandwidth","l7Flow_inFlux"]`,
		"--Interval", interval, "--Filters", string(filters)}
	if target.zone != "" {
		if !edgeZone.MatchString(target.zone) {
			return cdnUsage{}, badRequest("请检查 EdgeOne 的 zone_id")
		}
		zones, _ := json.Marshal([]string{target.zone})
		args = append(args, "--ZoneIds", string(zones))
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	raw, err := fetch(ctx, args...)
	if errors.Is(err, exec.ErrNotFound) {
		return cdnUsage{}, badRequest("请在 Pilothouse 主机安装并配置腾讯云 tccli")
	}
	var result struct {
		Data []struct {
			TypeValue []struct {
				MetricName string
				Detail     []struct {
					Timestamp int64
					Value     *float64
				}
			}
		}
	}
	if err != nil || json.Unmarshal(raw, &result) != nil || len(result.Data) != 1 {
		return cdnUsage{}, apiError{http.StatusBadGateway, "EdgeOne 查询失败，请检查域名、站点 ID 和腾讯云数据分析权限"}
	}
	names := map[string]string{"l7Flow_outFlux": "traffic", "l7Flow_request": "request", "l7Flow_outBandwidth": "bandwidth", "l7Flow_inFlux": "inbound"}
	for _, row := range result.Data[0].TypeValue {
		key := names[row.MetricName]
		if key == "" {
			continue
		}
		line := cdnSeries{Points: []Point{}}
		// The API can include the bucket starting at EndTime. Summarize
		// only the completed buckets displayed by the chart.
		for _, p := range row.Detail {
			if p.Timestamp < usage.Start || p.Timestamp >= until || p.Value == nil || *p.Value < 0 {
				continue
			}
			line.Points = append(line.Points, Point{T: p.Timestamp, V: *p.Value})
			if line.Value == nil {
				line.Value = new(float64)
			}
			if key == "bandwidth" {
				*line.Value = max(*line.Value, *p.Value)
			} else {
				*line.Value += *p.Value
			}
		}
		sort.Slice(line.Points, func(i, j int) bool { return line.Points[i].T < line.Points[j].T })
		usage.Series[key] = line
	}
	return usage, nil
}
