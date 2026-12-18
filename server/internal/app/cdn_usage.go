package app

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

// A domain detail always queries the provider. No scheduler, metrics store or
// project-wide aggregate participates in this read.
type cdnSeries struct {
	Value  *float64 `json:"value"`
	Points []Point  `json:"points"`
}

type cdnUsage struct {
	ResourceDetail
	Range     string               `json:"range,omitempty"`
	Ranges    []string             `json:"ranges,omitempty"`
	Console   string               `json:"console,omitempty"`
	Domain    string               `json:"domain"`
	Start     int64                `json:"start"`
	FetchedAt int64                `json:"fetchedAt"`
	End       int64                `json:"end,omitempty"`
	Step      int64                `json:"step,omitempty"`
	Area      string               `json:"area"`
	Series    map[string]cdnSeries `json:"series"`
}

var cdnHost = regexp.MustCompile(`^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$`)

type cdnTarget struct{ domain, area, provider, zone, domainID string }

func init() {
	usageAdapters["dogecloud"] = usageAdapter{
		kinds: []string{"cdn"}, ranges: []string{"today", "yesterday", "24h", "7d", "30d"},
		metrics: []DetailMetric{{"traffic", "流量", "B", "sum"}, {"bandwidth", "峰值带宽", "bps", "max"}, {"request", "请求数", "次", "sum"}, {"flux_hitrate", "流量命中率", "%", ""}},
		fetch: func(ctx context.Context, target cdnTarget, period string, now time.Time) (cdnUsage, error) {
			v, err := fetchCDNUsage(ctx, target.domain, target.area, period, now, dogeStat)
			if regexp.MustCompile(`^[0-9]+$`).MatchString(target.domainID) {
				v.Console = "https://console.dogecloud.com/cdn/domain?domainId=cdnd_" + target.domainID
			}
			return v, err
		},
	}
}

func (a *App) cdnResource(pid, rid string) (cdnTarget, error) {
	var endpoint string
	var target cdnTarget
	a.Store.Read(func(st *State) {
		p, r := findProject(st, pid), findResource(st, rid)
		if p == nil || r == nil || !contains(r.ProjectIDs, p.ID) {
			return
		}
		provider := strings.ToLower(r.Provider)
		if r.Kind != "cdn" && !slices.Contains(usageAdapters[provider].kinds, r.Kind) {
			return
		}
		target.provider, endpoint, target.area = provider, r.Endpoint, r.Meta["area"]
		target.domainID = strings.TrimPrefix(orDefault(r.Meta["domain_id"], r.Meta["domainId"]), "cdnd_")
		target.zone = r.Meta["zone_id"]
		if target.zone == "" {
			target.zone = r.Meta["zone"]
		}
	})
	if target.provider == "" && endpoint == "" {
		return target, notFound("项目中找不到该 CDN 资源")
	}
	if _, ok := usageAdapters[target.provider]; !ok {
		return target, badRequest("当前 CDN 暂未接入厂商用量接口")
	}
	if !strings.Contains(endpoint, "://") {
		endpoint = "https://" + endpoint
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || !cdnHost.MatchString(strings.ToLower(u.Hostname())) {
		return target, badRequest("请为 CDN 资源配置单个加速域名")
	}
	if target.area != "oversea" {
		target.area = "china"
	}
	target.domain = strings.ToLower(u.Hostname())
	return target, nil
}

var errDogeConfig = errors.New("未配置多吉云接口，请检查服务端的多吉云凭据或 doge.py")

// Keep authentication on the host. Existing installations can reuse their
// collector's signing helper, with a fixed path and separate argv entries.
func dogeStat(ctx context.Context, path string, query url.Values) ([]byte, error) {
	ak, sk := os.Getenv("DOGECLOUD_ACCESS_KEY"), os.Getenv("DOGECLOUD_SECRET_KEY")
	if ak == "" && sk == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, errDogeConfig
		}
		script := filepath.Join(home, ".pilothouse-scripts", "doge.py")
		if _, err := os.Stat(script); err != nil {
			return nil, errDogeConfig
		}
		args := []string{script, "--get", path}
		for _, k := range []string{"domains", "start_date", "end_date", "area", "granularity"} {
			args = append(args, k+"="+query.Get(k))
		}
		cmd := exec.CommandContext(ctx, "python3", args...)
		cmd.Dir = filepath.Dir(script)
		return cmd.Output()
	}
	if ak == "" || sk == "" {
		return nil, errDogeConfig
	}
	uri := path + "?" + query.Encode()
	mac := hmac.New(sha1.New, []byte(sk)) // DogeCloud's API signing scheme.
	mac.Write([]byte(uri + "\n"))
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.dogecloud.com"+uri, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "TOKEN "+ak+":"+hex.EncodeToString(mac.Sum(nil)))
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errors.New("多吉云请求失败")
	}
	return io.ReadAll(io.LimitReader(res.Body, 2<<20))
}

type usageWindow struct {
	start, end time.Time // Beijing time, end exclusive
	step       int64
	interval   string
}

func cdnWindow(period string, now time.Time) (usageWindow, error) {
	local := now.In(time.FixedZone("UTC+8", 8*3600))
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, local.Location())
	w := usageWindow{midnight, midnight.AddDate(0, 0, 1), 300, "5min"}
	switch period {
	case "", "today":
	case "yesterday":
		w.start, w.end = midnight.AddDate(0, 0, -1), midnight
	case "24h":
		w.end = local.Truncate(5 * time.Minute)
		w.start = w.end.Add(-24 * time.Hour)
	case "7d", "30d":
		days := 7
		if period == "30d" {
			days = 30
		}
		w.start, w.step, w.interval = w.end.AddDate(0, 0, -days), 3600, "hour"
	default:
		return usageWindow{}, badRequest("不支持的用量时间范围")
	}
	return w, nil
}

func parseCDNSeries(raw []byte, w usageWindow, now int64) (cdnSeries, bool) {
	var response struct {
		Code int
		Data struct {
			Overall *float64
			Result  []struct {
				Date  string
				Start int64
				Data  []*float64
			}
		}
	}
	if json.Unmarshal(raw, &response) != nil || response.Code != 200 {
		return cdnSeries{}, false
	}
	s := cdnSeries{Value: response.Data.Overall, Points: []Point{}}
	seen := make(map[int64]bool)
	for _, row := range response.Data.Result {
		day, err := time.ParseInLocation(time.DateOnly, row.Date, w.start.Location())
		if err != nil || day.Unix() != row.Start || row.Start >= w.end.Unix() || row.Start+86400 <= w.start.Unix() || seen[row.Start] {
			continue
		}
		seen[row.Start] = true
		for i, v := range row.Data {
			ts := row.Start + int64(i)*w.step
			// The provider pads the whole day with zeroes, even before it happens.
			if ts+w.step > min(w.end.Unix(), now) || ts >= row.Start+86400 {
				break
			}
			if ts >= w.start.Unix() && v != nil && *v >= 0 {
				s.Points = append(s.Points, Point{T: ts, V: *v})
			}
		}
	}
	sort.Slice(s.Points, func(i, j int) bool { return s.Points[i].T < s.Points[j].T })
	return s, len(seen) > 0
}

// A rolling window can intersect two calendar days. Provider totals include
// both full days, so aggregate only the buckets retained for this window.
func summarizeCDNWindow(series map[string]cdnSeries) {
	traffic := make(map[int64]float64)
	for _, p := range series["traffic"].Points {
		traffic[p.T] = p.V
	}
	for key, line := range series {
		var value, weight float64
		for _, p := range line.Points {
			switch key {
			case "flux_hitrate":
				value += p.V * traffic[p.T]
				weight += traffic[p.T]
			case "bandwidth":
				value = max(value, p.V)
			default:
				value += p.V
			}
		}
		line.Value = nil
		if key == "flux_hitrate" {
			if weight > 0 {
				line.Value = new(value / weight)
			}
		} else if len(line.Points) > 0 {
			line.Value = &value
		}
		series[key] = line
	}
}

type cdnFetcher func(context.Context, string, url.Values) ([]byte, error)

func fetchCDNUsage(ctx context.Context, domain, area, period string, now time.Time, fetch cdnFetcher) (cdnUsage, error) {
	w, err := cdnWindow(period, now)
	if err != nil {
		return cdnUsage{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	result := cdnUsage{Domain: domain, Start: w.start.Unix(), End: w.end.Unix(), Step: w.step, FetchedAt: now.Unix(), Area: area, Series: map[string]cdnSeries{}}
	q := url.Values{"domains": {domain}, "start_date": {w.start.Format(time.DateOnly)}, "end_date": {w.end.Add(-time.Second).Format(time.DateOnly)}, "granularity": {w.interval}, "area": {area}}
	type part struct {
		key    string
		series cdnSeries
		ok     bool
		err    error
	}
	paths := []string{"traffic", "bandwidth", "request", "flux_hitrate"}
	ch := make(chan part, len(paths))
	for _, k := range paths {
		go func() {
			raw, err := fetch(ctx, "/cdn/stat/"+k+".json", q)
			s, ok := parseCDNSeries(raw, w, now.Unix())
			ch <- part{k, s, err == nil && ok, err}
		}()
	}
	missingConfig := false
	for range paths {
		p := <-ch
		if errors.Is(p.err, errDogeConfig) {
			missingConfig = true
		}
		if p.ok {
			result.Series[p.key] = p.series
		}
	}
	if missingConfig {
		return cdnUsage{}, badRequest(errDogeConfig.Error())
	}
	if len(result.Series) == 0 {
		return cdnUsage{}, apiError{http.StatusBadGateway, "多吉云暂未返回该时段用量，请检查域名和接口授权后重试"}
	}
	if period == "24h" {
		summarizeCDNWindow(result.Series)
	}
	return result, nil
}

func (a *App) readCDNUsage(ctx context.Context, pid, rid, period string) (cdnUsage, error) {
	target, err := a.cdnResource(pid, rid)
	if err != nil {
		return cdnUsage{}, err
	}
	adapter := usageAdapters[target.provider]
	if period == "" {
		period = adapter.ranges[0]
	}
	if !slices.Contains(adapter.ranges, period) {
		return cdnUsage{}, badRequest("该资源不支持所选时间范围")
	}
	u, err := adapter.fetch(ctx, target, period, time.Now())
	u.Metrics, u.Ranges, u.Range = adapter.metrics, adapter.ranges, period
	return u, err
}

func (a *App) handleCDNUsage(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	return a.readCDNUsage(r.Context(), r.PathValue("id"), r.PathValue("resource"), r.URL.Query().Get("range"))
}
