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
	Domain    string               `json:"domain"`
	Start     int64                `json:"start"`
	FetchedAt int64                `json:"fetchedAt"`
	Area      string               `json:"area"`
	Series    map[string]cdnSeries `json:"series"`
}

var cdnHost = regexp.MustCompile(`^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$`)

func (a *App) cdnResource(pid, rid string) (string, string, error) {
	var endpoint, provider, area string
	a.Store.Read(func(st *State) {
		p, r := findProject(st, pid), findResource(st, rid)
		if p == nil || r == nil || r.Kind != "cdn" || !contains(r.ProjectIDs, p.ID) {
			return
		}
		provider, endpoint, area = r.Provider, r.Endpoint, r.Meta["area"]
	})
	if provider == "" && endpoint == "" {
		return "", "", notFound("项目中找不到该 CDN 资源")
	}
	if !strings.EqualFold(provider, "dogecloud") {
		return "", "", badRequest("当前 CDN 暂未接入厂商用量接口")
	}
	if !strings.Contains(endpoint, "://") {
		endpoint = "https://" + endpoint
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || !cdnHost.MatchString(strings.ToLower(u.Hostname())) {
		return "", "", badRequest("请为 CDN 资源配置单个加速域名")
	}
	if area != "oversea" {
		area = "china"
	}
	return strings.ToLower(u.Hostname()), area, nil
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

func parseCDNSeries(raw []byte, day string, start, now int64) (cdnSeries, bool) {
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
	for _, row := range response.Data.Result {
		if row.Date != day || row.Start != start {
			continue
		}
		s := cdnSeries{Value: response.Data.Overall, Points: []Point{}}
		for i, v := range row.Data {
			ts := start + int64(i)*300
			// The provider pads the whole day with zeroes, even before it happens.
			if ts+300 > now || i >= 288 {
				break
			}
			if v != nil && *v >= 0 {
				s.Points = append(s.Points, Point{T: ts, V: *v})
			}
		}
		return s, true
	}
	return cdnSeries{}, false
}

type cdnFetcher func(context.Context, string, url.Values) ([]byte, error)

func fetchCDNUsage(ctx context.Context, domain, area string, now time.Time, fetch cdnFetcher) (cdnUsage, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	local := now.In(time.FixedZone("UTC+8", 8*3600))
	day := local.Format(time.DateOnly)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, local.Location()).Unix()
	result := cdnUsage{Domain: domain, Start: start, FetchedAt: now.Unix(), Area: area, Series: map[string]cdnSeries{}}
	q := url.Values{"domains": {domain}, "start_date": {day}, "end_date": {day}, "granularity": {"5min"}, "area": {area}}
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
			s, ok := parseCDNSeries(raw, day, start, now.Unix())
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
		return cdnUsage{}, apiError{http.StatusBadGateway, "多吉云暂未返回今日用量，请检查域名和接口授权后重试"}
	}
	return result, nil
}

func (a *App) readCDNUsage(ctx context.Context, pid, rid string) (cdnUsage, error) {
	domain, area, err := a.cdnResource(pid, rid)
	if err != nil {
		return cdnUsage{}, err
	}
	return fetchCDNUsage(ctx, domain, area, time.Now(), dogeStat)
}

func (a *App) handleCDNUsage(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	return a.readCDNUsage(r.Context(), r.PathValue("id"), r.PathValue("resource"))
}
