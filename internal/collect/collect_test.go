package collect

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/wkn00/k3s-dash/internal/kube"
)

// cluster serves a healthy three-node cluster, with per-path overrides
// so a test can make exactly one source fail.
func cluster(t *testing.T, fail map[string]int) *kube.Client {
	t.Helper()
	return clusterWithWorker(t, fail, `"status":{"conditions":[{"type":"Ready","status":"True"}],`)
}

func clusterWithWorker(t *testing.T, fail map[string]int, worker string) *kube.Client {
	t.Helper()
	bodies := map[string]string{
		"/api/v1/nodes": `{"items":[
		 {"metadata":{"name":"wk","labels":{"node-role.kubernetes.io/control-plane":"true"}},
		  "status":{"conditions":[{"type":"Ready","status":"True"}],"nodeInfo":{"kubeletVersion":"v1.35.5+k3s1"},
		            "capacity":{"cpu":"8","memory":"16308880Ki"}}},
		 {"metadata":{"name":"wk1","labels":{}},
		  ` + worker + `"nodeInfo":{"kubeletVersion":"v1.35.5+k3s1"},
		            "capacity":{"cpu":"4","memory":"8154440Ki"}}}]}`,
		"/api/v1/pods":                          `{"items":[{"metadata":{"name":"gsm-frontend-a","namespace":"gsm","labels":{"app":"gsm-frontend"}},"spec":{"nodeName":"wk1"},"status":{"phase":"Running","podIP":"10.42.1.5","containerStatuses":[{"restartCount":2}]}}]}`,
		"/apis/apps/v1/deployments":             `{"items":[{"metadata":{"name":"gsm-frontend","namespace":"gsm"},"spec":{"replicas":1,"selector":{"matchLabels":{"app":"gsm-frontend"}}},"status":{"readyReplicas":1}}]}`,
		"/apis/apps/v1/statefulsets":            `{"items":[]}`,
		"/apis/apps/v1/daemonsets":              `{"items":[]}`,
		"/api/v1/events":                        `{"items":[]}`,
		"/apis/metrics.k8s.io/v1beta1/nodes":    `{"items":[{"metadata":{"name":"wk"},"usage":{"cpu":"578630136n","memory":"3696868Ki"}},{"metadata":{"name":"wk1"},"usage":{"cpu":"290m","memory":"1495Mi"}}]}`,
		"/api/v1/nodes/wk/proxy/stats/summary":  `{"node":{"fs":{"usedBytes":100,"capacityBytes":1000}}}`,
		"/api/v1/nodes/wk1/proxy/stats/summary": `{"node":{"fs":{"usedBytes":200,"capacityBytes":1000}}}`,
		"/api/v1/namespaces/k3s-dash/pods":      `{"items":[{"metadata":{"name":"agent-a","namespace":"k3s-dash"},"spec":{"nodeName":"wk"},"status":{"phase":"Running","podIP":"10.42.0.9"}},{"metadata":{"name":"agent-b","namespace":"k3s-dash"},"spec":{"nodeName":"wk1"},"status":{"phase":"Running","podIP":"10.42.1.9"}}]}`,
		"/api/v1/namespaces":                    `{"items":[{"metadata":{"name":"gsm"},"status":{"phase":"Active"}}]}`,
		"/api/v1/resourcequotas":                `{"items":[]}`,
		"/api/v1/limitranges":                   `{"items":[]}`,
		"/api/v1/persistentvolumeclaims":        `{"items":[]}`,
		"/api/v1/services":                      `{"items":[]}`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if code, ok := fail[r.URL.Path]; ok {
			w.WriteHeader(code)
			_, _ = w.Write([]byte(`{"message":"induced failure"}`))
			return
		}
		body, ok := bodies[r.URL.Path]
		if !ok {
			t.Errorf("unexpected request path %q", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return &kube.Client{Base: srv.URL, HTTP: srv.Client()}
}

// agents serves /hw for every node, unless the node is listed in broken.
func agents(t *testing.T, broken map[string]bool) (*httptest.Server, func(kube.Pod) string) {
	t.Helper()
	byIP := map[string]string{"10.42.0.9": "wk", "10.42.1.9": "wk1"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		node := r.URL.Query().Get("node")
		if broken[node] {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		temp := 41.5
		pct := 100
		_ = json.NewEncoder(w).Encode(map[string]any{
			"node": node, "tempC": temp,
			"battery": map[string]any{"percent": pct, "status": "Full", "acOnline": true},
		})
	}))
	t.Cleanup(srv.Close)
	return srv, func(p kube.Pod) string {
		return fmt.Sprintf("%s/hw?node=%s", srv.URL, byIP[p.IP])
	}
}

func opts(agentURL func(kube.Pod) string) Options {
	return Options{
		Namespace:     "k3s-dash",
		AgentSelector: "app=k3s-dash-agent",
		AgentPort:     9100,
		PerSource:     2 * time.Second,
		AgentURL:      agentURL,
	}
}

func TestSampleHealthyCluster(t *testing.T) {
	_, agentURL := agents(t, nil)
	got := Sample(context.Background(), cluster(t, nil), http.DefaultClient, opts(agentURL))

	if len(got.Degraded) != 0 {
		t.Errorf("Degraded = %v, want empty on a healthy cluster", got.Degraded)
	}
	if len(got.Nodes) != 2 {
		t.Errorf("len(Nodes) = %d, want 2", len(got.Nodes))
	}
	if len(got.FS) != 2 {
		t.Errorf("len(FS) = %d, want 2", len(got.FS))
	}
	if len(got.HW) != 2 {
		t.Errorf("len(HW) = %d, want 2", len(got.HW))
	}
	if hwSnap, ok := got.HW["wk1"]; !ok || hwSnap.TempC == nil || *hwSnap.TempC != 41.5 {
		t.Errorf("HW[wk1] = %+v, want tempC 41.5 keyed by node name", hwSnap)
	}
	if got.At.IsZero() {
		t.Error("At is zero, want the sample time")
	}
}

func TestSampleReadsNamespaceScopedSources(t *testing.T) {
	_, agentURL := agents(t, nil)
	got := Sample(context.Background(), cluster(t, nil), http.DefaultClient, opts(agentURL))

	if len(got.Namespaces) != 1 || got.Namespaces[0].Name != "gsm" {
		t.Errorf("Namespaces = %+v, want one namespace gsm", got.Namespaces)
	}
	// Nil vs. empty-but-present all read the same to the caller here; the
	// fixture returns empty lists, so the fields must be non-nil so a
	// caller can range over them without a nil check.
	if got.Quotas == nil || got.LimitRanges == nil || got.PVCs == nil || got.Services == nil {
		t.Errorf("expected non-nil empty slices, got Quotas=%v LimitRanges=%v PVCs=%v Services=%v",
			got.Quotas, got.LimitRanges, got.PVCs, got.Services)
	}
}

func TestSampleDegradesPerSource(t *testing.T) {
	tests := []struct {
		name         string
		failPath     string
		brokenAgent  string
		wantDegraded string
		check        func(t *testing.T, r Raw)
	}{
		{
			name: "metrics-server down", failPath: "/apis/metrics.k8s.io/v1beta1/nodes",
			wantDegraded: "metrics-server",
			check: func(t *testing.T, r Raw) {
				if len(r.Nodes) != 2 {
					t.Error("nodes disappeared when metrics-server failed")
				}
				if len(r.Usage) != 0 {
					t.Errorf("Usage = %v, want empty", r.Usage)
				}
			},
		},
		{
			name: "one kubelet wedged", failPath: "/api/v1/nodes/wk1/proxy/stats/summary",
			wantDegraded: "kubelet/wk1",
			check: func(t *testing.T, r Raw) {
				if _, ok := r.FS["wk"]; !ok {
					t.Error("wk filesystem missing: one bad kubelet must not lose the others")
				}
				if _, ok := r.FS["wk1"]; ok {
					t.Error("wk1 filesystem present, want it absent")
				}
			},
		},
		{
			name: "one agent unreachable", brokenAgent: "wk1",
			wantDegraded: "agent/wk1",
			check: func(t *testing.T, r Raw) {
				if _, ok := r.HW["wk"]; !ok {
					t.Error("wk hardware missing: one bad agent must not lose the others")
				}
			},
		},
		{
			name: "events forbidden", failPath: "/api/v1/events",
			wantDegraded: "kubernetes/events",
			check: func(t *testing.T, r Raw) {
				if len(r.Workloads) != 1 {
					t.Error("workloads disappeared when events failed")
				}
			},
		},
		{
			name: "quotas forbidden", failPath: "/api/v1/resourcequotas",
			wantDegraded: "kubernetes/quotas",
			check: func(t *testing.T, r Raw) {
				if len(r.Namespaces) != 1 {
					t.Error("namespaces disappeared when quotas failed")
				}
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			fail := map[string]int{}
			if tc.failPath != "" {
				fail[tc.failPath] = http.StatusInternalServerError
			}
			broken := map[string]bool{}
			if tc.brokenAgent != "" {
				broken[tc.brokenAgent] = true
			}
			_, agentURL := agents(t, broken)
			got := Sample(context.Background(), cluster(t, fail), http.DefaultClient, opts(agentURL))

			if !slices.Contains(got.Degraded, tc.wantDegraded) {
				t.Errorf("Degraded = %v, want it to contain %q", got.Degraded, tc.wantDegraded)
			}
			tc.check(t, got)
		})
	}
}

// A hung source must not hold the whole sample past its own timeout.
func TestSampleBoundsASlowSource(t *testing.T) {
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	t.Cleanup(slow.Close)
	_, agentURL := agents(t, nil)
	_ = agentURL
	o := opts(nil)
	o.PerSource = 150 * time.Millisecond
	o.AgentURL = func(p kube.Pod) string { return slow.URL + "/hw" }

	start := time.Now()
	got := Sample(context.Background(), cluster(t, nil), http.DefaultClient, o)
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Errorf("Sample took %v, want it bounded near PerSource", elapsed)
	}
	if len(got.Nodes) != 2 {
		t.Error("nodes missing: a slow agent must not affect the Kubernetes reads")
	}
	if len(got.Degraded) == 0 {
		t.Error("Degraded is empty, want the timed-out agents listed")
	}
}

func TestPlannedShutdown(t *testing.T) {
	_, url := agents(t, nil)
	o := opts(url)
	o.PlannedShutdowns = []string{"wk1"}
	for _, tc := range []struct {
		ready             string
		cordoned, planned bool
	}{
		{"Unknown", true, true}, {"True", true, false}, {"Unknown", false, false},
	} {
		worker := fmt.Sprintf(`"spec":{"unschedulable":%t},"status":{"conditions":[{"type":"Ready","status":"%s"}],`, tc.cordoned, tc.ready)
		got := Sample(context.Background(), clusterWithWorker(t, nil, worker), http.DefaultClient, o)
		_, fs := got.FS["wk1"]
		_, hw := got.HW["wk1"]
		want := 2
		if tc.planned {
			want = 1
		}
		if got.Nodes[1].Shutdown != tc.planned || fs == tc.planned || hw == tc.planned || got.RunningAgents == nil || *got.RunningAgents != want || len(got.Degraded) != 0 {
			t.Errorf("worker %+v, sample %+v", tc, got)
		}
	}
}

// metrics-server dials each node's InternalIP itself, so it can lose a node
// the API server still reaches. The kubelet summary fills that gap.
func TestUsageFallsBackToKubelet(t *testing.T) {
	const summary = `{"node":{"cpu":{"usageNanoCores":462002685},"memory":{"workingSetBytes":2111500288},"fs":{"usedBytes":200,"capacityBytes":1000}}}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := `{"items":[]}`
		switch r.URL.Path {
		case "/api/v1/nodes":
			body = `{"items":[{"metadata":{"name":"wk"}},{"metadata":{"name":"wk0"}},{"metadata":{"name":"bare"}}]}`
		case "/apis/metrics.k8s.io/v1beta1/nodes":
			body = `{"items":[{"metadata":{"name":"wk0"},"usage":{"cpu":"2","memory":"1Ki"}}]}`
		case "/api/v1/nodes/wk/proxy/stats/summary", "/api/v1/nodes/wk0/proxy/stats/summary":
			body = summary
		case "/api/v1/nodes/bare/proxy/stats/summary":
			body = `{"node":{"fs":{"usedBytes":200,"capacityBytes":1000}}}`
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	got := Sample(context.Background(), &kube.Client{Base: srv.URL, HTTP: srv.Client()}, http.DefaultClient, opts(nil))

	if u := got.Usage["wk"]; u.CPUCores < 0.462 || u.CPUCores > 0.4621 || u.MemoryBytes != 2111500288 {
		t.Errorf("wk usage = %+v, want the kubelet's numbers", u)
	}
	if u := got.Usage["wk0"]; u.CPUCores != 2 || u.MemoryBytes != 1024 {
		t.Errorf("wk0 usage = %+v, want metrics-server to win when it reports", u)
	}
	if u, ok := got.Usage["bare"]; ok {
		t.Errorf("bare usage = %+v, want absent rather than a fake zero", u)
	}
}

// A listed worker removed from the cluster is still a machine that is off.
func TestPlannedShutdownOfRemovedNode(t *testing.T) {
	_, url := agents(t, nil)
	o := opts(url)
	o.PlannedShutdowns = []string{"", " wk3 ", "wk1", "wk3"}
	got := Sample(context.Background(), cluster(t, nil), http.DefaultClient, o)
	if len(got.Nodes) != 3 || got.Nodes[2].Name != "wk3" || !got.Nodes[2].Shutdown || got.Nodes[1].Shutdown || len(got.Degraded) != 0 {
		t.Errorf("nodes %+v, degraded %v; want wk3 added once as shut down", got.Nodes, got.Degraded)
	}

	// If the node list itself failed, absence proves nothing.
	got = Sample(context.Background(), cluster(t, map[string]int{"/api/v1/nodes": 500}), http.DefaultClient, o)
	if len(got.Nodes) != 0 {
		t.Errorf("nodes = %+v, want none when the node list is unavailable", got.Nodes)
	}
}
