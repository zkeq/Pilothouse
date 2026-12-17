package app

import (
	"encoding/json"
	"testing"
	"time"
)

func TestRankingWidgetHTTP(t *testing.T) {
	a, _ := testAgent(t)
	for key, values := range map[string][]float64{"a": {10, 15, 2}, "b": {10, 13}} {
		for i, value := range values {
			a.Store.Metrics.Add("p", key, time.Now().Add(time.Duration(i-5)*time.Minute), value)
		}
	}
	url := "/api/projects/p/widgets"
	body := topologyRequest(t, a, "POST", url, `{"title":"访问","type":"ranking","size":"lg","config":{"series":[{"metric":"b"},{"metric":"a","label":"A"},{"metric":"missing"}],"agg":"increase","limit":1}}`, 200)
	var w struct {
		ID   string
		Data struct {
			Rows    []rankRow
			Total   float64
			Missing int
		}
	}
	if err := json.Unmarshal([]byte(body), &w); err != nil || w.ID == "" || w.Data.Total != 10 || w.Data.Missing != 1 || len(w.Data.Rows) != 2 || w.Data.Rows[0].Share != 70 || w.Data.Rows[0].Label != "A" || w.Data.Rows[1].Value != 3 {
		t.Fatal(body)
	}
	topologyRequest(t, a, "PATCH", "/api/widgets/"+w.ID, `{"config":{"series":[{"metric":"a"},{"metric":"a"}]}}`, 400)
	topologyRequest(t, a, "POST", url, `{"title":"X","type":"ranking","config":{}}`, 400)
	topologyRequest(t, a, "POST", url, `{"title":"X","type":"ranking","id":"existing"}`, 400)
	res := topologyRequest(t, a, "POST", url, `{"title":"内存趋势","type":"chart","size":"lg","order":21,"config":{"kind":"area","unit":"MB","range":"24h","series":[{"metric":"a","label":"A"}]}}`, 200)
	var chart struct {
		Order int
		Size  string
		Data  struct{ Series []struct{ Points []Point } }
	}
	if err := json.Unmarshal([]byte(res), &chart); err != nil || chart.Order != 21 || chart.Size != "lg" || len(chart.Data.Series) != 1 || len(chart.Data.Series[0].Points) != 3 {
		t.Fatal(res)
	}
}

func TestRankingCollectorAgent(t *testing.T) {
	a, ls := testAgent(t)
	if err := a.Store.Write(func(st *State) error {
		st.Settings.ApprovalMode = "yolo"
		st.Collectors = append(st.Collectors, &Collector{ID: "rows", ProjectID: "p", LastData: []any{
			map[string]any{"page": "首页", "path": "/", "pv": "15"},
			map[string]any{"page": "聊天", "path": "/chat", "pv": float64(45)},
			map[string]any{"page": "无数据"},
		}})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	cfg := map[string]any{"collector_id": "rows", "labelKey": "page", "detailKey": "path", "valueKey": "pv"}
	_, err := a.Agents.ExecTool(t.Context(), ls, "ph_upsert_widget", map[string]any{"project_id": "p", "type": "ranking", "title": "页面", "config": cfg})
	if err != nil {
		t.Fatal(err)
	}
	b := a.Board("p")
	if len(b) != 1 {
		t.Fatal(len(b))
	}
	rows := b[0].Data["rows"].([]rankRow)
	if len(rows) != 2 || rows[0].Detail != "/chat" || rows[0].Share != 75 || b[0].Data["missing"] != 1 {
		t.Fatal(b)
	}
	other := a.ResolveWidget(&Widget{ProjectID: "other", Type: "ranking", Config: cfg})
	if other["count"] != 0 {
		t.Fatal("cross-project data")
	}
}
