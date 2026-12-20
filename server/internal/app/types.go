package app

import "time"

// Status values shared by collectors, resources, projects and servers.
const (
	StatusOK      = "ok"
	StatusWarn    = "warn"
	StatusDown    = "down"
	StatusUnknown = "unknown"
)

// Settings holds server-wide configuration. Secrets are never serialized to clients.
type Settings struct {
	GlobalMemory       string   `json:"globalMemory"`
	UsageBucketMinutes int      `json:"usageBucketMinutes,omitempty"` // Display window, independent of sampling
	UsageCurve         string   `json:"usageCurve,omitempty"`         // interval | cumulative
	Engine             string   `json:"engine"`                       // auto | omp | builtin
	ModelProtocol      string   `json:"modelProtocol"`                // openai | responses | anthropic | gemini
	ModelBaseURL       string   `json:"modelBaseUrl"`
	ModelAPIKey        string   `json:"modelApiKey,omitempty"`
	Model              string   `json:"model"`
	Models             []string `json:"models"`
	ThinkingLevel      string   `json:"thinkingLevel"` // off | low | medium | high
	ApprovalMode       string   `json:"approvalMode"`  // yolo | write | always-ask
	OmpPath            string   `json:"ompPath"`
	DefaultInterval    int      `json:"defaultInterval"` // seconds
	InstanceName       string   `json:"instanceName"`
	PublicURL          string   `json:"publicUrl"`
	ListenURL          string   `json:"listenUrl,omitempty"` // last generated endpoint
	AutoPort           int      `json:"autoPort,omitempty"`  // preferred on restart, never a fixed --listen
}

type Project struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   string         `json:"description"`
	Tags          []string       `json:"tags"`
	Color         string         `json:"color"`
	Order         int            `json:"order"`
	Memory        string         `json:"memory"` // markdown runbook / operating rules
	MemorySources []MemorySource `json:"memorySources"`
	IngestToken   string         `json:"ingestToken,omitempty"`
	CreatedAt     time.Time      `json:"createdAt"`
	UpdatedAt     time.Time      `json:"updatedAt"`
}

type MemorySource struct {
	Path     string    `json:"path"`
	ServerID string    `json:"serverId,omitempty"` // empty = this host
	Bytes    int       `json:"bytes"`
	LoadedAt time.Time `json:"loadedAt"`
}

// Resource is one piece of a project's delivery chain: a frontend on EdgeOne,
// a CDN zone, a docker container on a server, a domain...
type Resource struct {
	ID         string            `json:"id"`
	ProjectIDs []string          `json:"projectIds"`
	Kind       string            `json:"kind"`     // frontend | backend | cdn | server | container | database | domain | queue | storage | other
	Provider   string            `json:"provider"` // edgeone | cloudflare | tencentcloud | aliyun | docker | vercel | self | ...
	Name       string            `json:"name"`
	Endpoint   string            `json:"endpoint"`
	ServerID   string            `json:"serverId,omitempty"`
	Container  string            `json:"container,omitempty"`
	Upstream   string            `json:"upstream,omitempty"` // resource id requests flow to next
	Meta       map[string]string `json:"meta"`
	Detail     *ResourceDetail   `json:"detail,omitempty"`
	Notes      string            `json:"notes"`
	CreatedAt  time.Time         `json:"createdAt"`
}

type Server struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Host       string            `json:"host"`
	Port       int               `json:"port"`
	User       string            `json:"user"`
	AuthType   string            `json:"authType"` // password | key | local
	Password   string            `json:"password,omitempty"`
	PrivateKey string            `json:"privateKey,omitempty"`
	Tags       []string          `json:"tags"`
	Facts      map[string]string `json:"facts"`
	Status     string            `json:"status"`
	LastSeen   *time.Time        `json:"lastSeen,omitempty"`
	LastError  string            `json:"lastError"`
	CreatedAt  time.Time         `json:"createdAt"`
}

// Collector is a repeatable sampling job. Agents create them; the scheduler runs them.
type Collector struct {
	ID           string             `json:"id"`
	ProjectID    string             `json:"projectId"`
	ResourceID   string             `json:"resourceId,omitempty"`
	Name         string             `json:"name"`
	Type         string             `json:"type"`     // http | server | docker | command | ssh_command | push
	Interval     int                `json:"interval"` // seconds
	Enabled      bool               `json:"enabled"`
	MetricPrefix string             `json:"metricPrefix"`
	Config       map[string]string  `json:"config"`
	FailAfter    int                `json:"failAfter"` // consecutive failures before alerting
	LastRun      *time.Time         `json:"lastRun,omitempty"`
	LastRecorded *time.Time         `json:"lastRecorded,omitempty"` // Last scheduled or manual sample, independent of LIVE
	LastStatus   string             `json:"lastStatus"`
	LastMessage  string             `json:"lastMessage"`
	LastDuration int64              `json:"lastDurationMs"`
	LastValues   map[string]float64 `json:"lastValues"`
	LastData     any                `json:"lastData,omitempty"`
	FailCount    int                `json:"failCount"`
	CreatedAt    time.Time          `json:"createdAt"`
}

// Widget is a panel tile. ProjectID "" means the global overview board.
type Widget struct {
	ID        string         `json:"id"`
	ProjectID string         `json:"projectId"`
	Title     string         `json:"title"`
	Type      string         `json:"type"` // stat | chart | status | progress | tasks | gauge | ranking | table | markdown | custom | alerts
	Size      string         `json:"size"` // sm | md | lg | xl
	Pinned    bool           `json:"pinned"`
	Order     int            `json:"order"`
	Config    map[string]any `json:"config"`
	UpdatedAt time.Time      `json:"updatedAt"`
}

// Task is a business task reported by a product (e.g. a "skill" job run).
type Task struct {
	ID         string     `json:"id"`
	ProjectID  string     `json:"projectId"`
	ExternalID string     `json:"externalId"`
	Name       string     `json:"name"`
	Group      string     `json:"group"`
	Status     string     `json:"status"` // queued | running | success | failed | cancelled
	Progress   float64    `json:"progress"`
	Message    string     `json:"message"`
	StartedAt  *time.Time `json:"startedAt,omitempty"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
	UpdatedAt  time.Time  `json:"updatedAt"`
}

type Alert struct {
	FailedProbes []time.Time     `json:"failedProbes,omitempty"` // Start times in the triggering round.
	Deliveries   []AlertDelivery `json:"deliveries,omitempty"`
	ID           string          `json:"id"`
	ProjectID    string          `json:"projectId"`
	Source       string          `json:"source"`
	Severity     string          `json:"severity"` // info | warning | critical
	Title        string          `json:"title"`
	Message      string          `json:"message"`
	Status       string          `json:"status"` // firing | acked | resolved
	Count        int             `json:"count"`
	CreatedAt    time.Time       `json:"createdAt"`
	UpdatedAt    time.Time       `json:"updatedAt"`
	ResolvedAt   *time.Time      `json:"resolvedAt,omitempty"`
}

type AlertDelivery struct {
	At        time.Time `json:"at"`
	Channel   string    `json:"channel"`
	Phase     string    `json:"phase"`
	Status    string    `json:"status"`
	MessageID string    `json:"messageId,omitempty"`
}

type AlertRule struct {
	ID        string  `json:"id"`
	ProjectID string  `json:"projectId"`
	Name      string  `json:"name"`
	Metric    string  `json:"metric"`
	Op        string  `json:"op"` // > >= < <= == !=
	Threshold float64 `json:"threshold"`
	For       int     `json:"for"` // consecutive breaches
	Severity  string  `json:"severity"`
	Enabled   bool    `json:"enabled"`
	breaches  int
}

type Channel struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Type        string            `json:"type"` // built-in delivery channel or script
	ProjectID   string            `json:"projectId,omitempty"`
	Secrets     map[string]string `json:"secrets,omitempty"`
	Config      map[string]string `json:"config,omitempty"`
	MinSeverity string            `json:"minSeverity"`
	Enabled     bool              `json:"enabled"`
	LastError   string            `json:"lastError"`
	LastSentAt  *time.Time        `json:"lastSentAt,omitempty"`
}

// Action is a named runbook operation with a guard that must hold before it runs.
type Action struct {
	ID          string     `json:"id"`
	ProjectID   string     `json:"projectId"`
	Name        string     `json:"name"`
	Description string     `json:"description"`
	Target      string     `json:"target"` // "local" or server id
	Command     string     `json:"command"`
	Guard       string     `json:"guard"` // none | no_running_tasks
	GuardGroup  string     `json:"guardGroup"`
	LastRun     *time.Time `json:"lastRun,omitempty"`
	LastResult  string     `json:"lastResult"`
	CreatedAt   time.Time  `json:"createdAt"`
}

type Activity struct {
	ID        string    `json:"id"`
	ProjectID string    `json:"projectId"`
	Kind      string    `json:"kind"`
	Text      string    `json:"text"`
	At        time.Time `json:"at"`
}

// ChatItem is one entry of an agent transcript, rendered by the client.
type ChatItem struct {
	position int
	ID       string        `json:"id"`
	Role     string        `json:"role"` // user | assistant | thinking | tool | ask | link | notice | form
	Text     string        `json:"text,omitempty"`
	Tool     *ToolCallInfo `json:"tool,omitempty"`
	Ask      *AskInfo      `json:"ask,omitempty"`
	Link     *LinkInfo     `json:"link,omitempty"`
	Form     *FormInfo     `json:"form,omitempty"`
	Level    string        `json:"level,omitempty"`
	At       time.Time     `json:"at"`
}

type ToolCallInfo struct {
	CallID  string `json:"callId"`
	Name    string `json:"name"`
	Args    any    `json:"args,omitempty"`
	Result  string `json:"result,omitempty"`
	IsError bool   `json:"isError"`
	Status  string `json:"status"` // running | done | error
}

type AskQuestion struct {
	ID       string      `json:"id"`
	Question string      `json:"question"`
	Options  []AskOption `json:"options"`
	Multi    bool        `json:"multi"`
}

type AskOption struct {
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

type AskInfo struct {
	RequestID string        `json:"requestId"`
	Title     string        `json:"title"`
	Questions []AskQuestion `json:"questions"`
	Kind      string        `json:"kind"` // ask | select | confirm | input
	Answered  bool          `json:"answered"`
	Answer    any           `json:"answer,omitempty"`
}

type LinkInfo struct {
	URL          string `json:"url"`
	Title        string `json:"title"`
	Provider     string `json:"provider"`
	Instructions string `json:"instructions"`
	UserCode     string `json:"userCode,omitempty"`
	Relay        bool   `json:"relay"` // show "paste the callback url" helper
	Done         bool   `json:"done"`
}

type FormInfo struct {
	RequestID string      `json:"requestId"`
	Title     string      `json:"title"`
	Kind      string      `json:"kind"` // server
	Fields    []FormField `json:"fields"`
	Submitted bool        `json:"submitted"`
	Summary   string      `json:"summary,omitempty"`
}

type FormField struct {
	Name        string   `json:"name"`
	Label       string   `json:"label"`
	Type        string   `json:"type"` // text | password | number | textarea | select
	Value       string   `json:"value,omitempty"`
	Placeholder string   `json:"placeholder,omitempty"`
	Options     []string `json:"options,omitempty"`
	Required    bool     `json:"required"`
}

type AgentSession struct {
	ID        string     `json:"id"`
	ProjectID string     `json:"projectId"`
	Title     string     `json:"title"`
	OmpID     string     `json:"ompId"`
	Engine    string     `json:"engine"`
	Items     []ChatItem `json:"items,omitempty"`
	CreatedAt time.Time  `json:"createdAt"`
	UpdatedAt time.Time  `json:"updatedAt"`
}

// State is everything persisted in state.json.
type State struct {
	Delivery     map[string]Delivery     `json:"delivery,omitempty"`
	SharedBoards []SharedBoard           `json:"sharedBoards,omitempty"`
	ServiceDays  map[string][]ServiceDay `json:"serviceDays,omitempty"`
	ExternalKeys []externalKey           `json:"externalAgentKeys,omitempty"`
	ProbeLogs    map[string][]ProbeLog   `json:"probeLogs,omitempty"`
	Version      int                     `json:"version"`
	Token        string                  `json:"token"`
	Settings     Settings                `json:"settings"`
	Projects     []*Project              `json:"projects"`
	Resources    []*Resource             `json:"resources"`
	Servers      []*Server               `json:"servers"`
	Collectors   []*Collector            `json:"collectors"`
	Widgets      []*Widget               `json:"widgets"`
	Tasks        []*Task                 `json:"tasks"`
	Alerts       []*Alert                `json:"alerts"`
	Rules        []*AlertRule            `json:"rules"`
	Channels     []*Channel              `json:"channels"`
	Actions      []*Action               `json:"actions"`
	Activity     []*Activity             `json:"activity"`
	Sessions     []*AgentSession         `json:"sessions"`
}
