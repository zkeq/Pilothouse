package app

// Buckets are built from recorded readings before line downsampling or LIVE overlays.
// A nil bucket has no observation, a measured zero has a non-nil value.
type usageSource struct {
	Project string     `json:"project"`
	Metric  string     `json:"metric"`
	Label   string     `json:"label"`
	Values  []*float64 `json:"values"`
}

type usageBreakdown struct {
	From      int64         `json:"from"`
	To        int64         `json:"to"`
	Step      int64         `json:"step"`
	UpdatedAt int64         `json:"updatedAt"`
	Sources   []usageSource `json:"sources"`
}

func newUsageBreakdown(from, to int64) *usageBreakdown {
	step := int64(3600)
	switch span := to - from; {
	case span <= 3600:
		step = 300
	case span <= 6*3600:
		step = 900
	case span > 86400:
		// Include today and the previous N-1 Beijing calendar days.
		step = 86400
		from = (beijingDay(to)+1)*step - 8*3600 - span
	}
	return &usageBreakdown{From: from, To: to, Step: step}
}

// Interval bars and curves share the same wall-clock boundaries, including
// the partial buckets at the edges of a rolling multi-day window.
func (d usageDisplay) breakdown(from, to int64) *usageBreakdown {
	if d.mode == "interval" {
		return &usageBreakdown{From: from, To: to, Step: int64(d.minutes) * 60}
	}
	return newUsageBreakdown(from, to)
}

func (b *usageBreakdown) add(pid, metric, label, counter string, factor float64, prev Point, raw []Point) {
	for _, src := range b.Sources {
		if src.Project == pid && src.Metric == metric {
			return
		}
	}
	start := b.From
	if b.Step < 86400 {
		start -= start % b.Step
	}
	values := make([]*float64, (b.To-start)/b.Step+1)
	for _, p := range raw {
		if p.T > b.To || p.V < 0 {
			continue
		}
		if p.T < b.From {
			prev = p
			continue
		}
		b.UpdatedAt = max(b.UpdatedAt, p.T)
		i := (p.T - start) / b.Step
		v := p.V
		switch counter {
		case "daily":
			if b.Step == 86400 {
				// The last reading already includes the entire observed day.
				v *= factor
				values[i] = &v
				continue
			}
			if prev.T == 0 || beijingDay(p.T) != beijingDay(prev.T) {
				// Only the midnight bucket has a known zero baseline. Never
				// attribute an entire day's traffic to a midday startup.
				midnight := beijingDay(p.T)*86400 - 8*3600
				if midnight < b.From || p.T >= midnight+b.Step {
					prev = p
					continue
				}
			} else if p.V < prev.V {
				// A downward revision within a day is not a counter reset.
				continue
			} else {
				v -= prev.V
			}
		case "total":
			if prev.T == 0 {
				prev = p
				continue
			}
			if p.V >= prev.V {
				v -= prev.V
			}
		case "interval":
			// Already measured per interval.
		}
		prev = p
		if values[i] == nil {
			values[i] = new(float64)
		}
		*values[i] += v * factor
	}
	b.Sources = append(b.Sources, usageSource{pid, metric, label, values})
}
