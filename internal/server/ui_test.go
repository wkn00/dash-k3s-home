package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/wkn00/k3s-dash/internal/state"
)

// The dependency-free contract for the page. These are the mistakes worth
// catching automatically; everything else about the page is judged by
// looking at it.
func TestPageIsSelfContained(t *testing.T) {
	page := string(uiHTML)

	// The SVG namespace URI is a constant, not a fetch, so match on the
	// constructs that actually pull bytes over the network.
	for _, forbidden := range []string{"<script src", "<link rel=\"stylesheet\"", "googleapis", "gstatic", "cdn.", "//unpkg", "integrity=", "@import"} {
		if strings.Contains(page, forbidden) {
			t.Errorf("page references %q — it must load no external resources", forbidden)
		}
	}
	for _, required := range []string{
		"/api/state", "/static/font/geist.woff2", "prefers-color-scheme",
		`id="nodes"`, `id="events"`, `id="degraded"`,
		// The 3D room: toggle, container, import map and the lazily
		// imported same-origin module.
		`id="view-3d"`, `id="room3d"`, `type="importmap"`, `/static/room3d.js`,
	} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q", required)
		}
	}
	// Event messages and names come from the cluster. The page builds its
	// DOM from text nodes only, so there is no escaping to forget.
	for _, sink := range []string{"innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"} {
		if strings.Contains(page, sink) {
			t.Errorf("page uses %s; cluster text must only ever become a text node", sink)
		}
	}
}

// An open tab must stay cheap: poll no faster than the cluster is sampled,
// not at all while hidden, and send the tag that earns an empty 304.
func TestPagePollsGently(t *testing.T) {
	page := string(uiHTML)
	for _, required := range []string{"sampleIntervalSeconds", "If-None-Match", "r.status !== 304", "visibilitychange", "document.hidden"} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q from its polling", required)
		}
	}
	if strings.Contains(page, "setInterval(tick") {
		t.Error("page polls on a fixed timer, which keeps running in a hidden tab")
	}
}

// Severity must never be carried by colour alone: the fixed status palette
// puts warning below 3:1 on the light surface by design, and the agreed
// mitigation is a word alongside the colour.
func TestSeverityShipsAWordNotJustAColour(t *testing.T) {
	page := string(uiHTML)
	for _, word := range []string{"NotReady", "degraded", "on battery", "overheating", "almost full"} {
		if !strings.Contains(page, word) {
			t.Errorf("page is missing the severity wording %q", word)
		}
	}
}

// Every colour is a light-dark() pair, so the OS setting works by default
// and data-theme only has to pin color-scheme to override it.
func TestDarkModeIsSelectedForBothScopes(t *testing.T) {
	page := string(uiHTML)
	for _, scope := range []string{"color-scheme: light dark", `:root[data-theme="light"] { color-scheme: light`, `:root[data-theme="dark"] { color-scheme: dark`, "light-dark("} {
		if !strings.Contains(page, scope) {
			t.Errorf("page is missing the theme rule %s", scope)
		}
	}
}

// The spec line names the hardware behind a node — model, cores, RAM,
// disk, OS. The key names come from state.Node's own JSON tags rather
// than from string literals here, so renaming a tag in Go and forgetting
// the page fails this test instead of silently rendering "undefined".
func TestPageRendersTheHardwareSpec(t *testing.T) {
	blob, err := json.Marshal(state.Node{})
	if err != nil {
		t.Fatalf("marshal state.Node: %v", err)
	}
	var keys map[string]any
	if err := json.Unmarshal(blob, &keys); err != nil {
		t.Fatalf("unmarshal state.Node: %v", err)
	}

	page := string(uiHTML)
	for _, field := range []string{
		"cpuModel", "cpuCores", "memTotalBytes", "diskTotalBytes",
		"osImage", "kernelVersion", "architecture",
	} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Node no longer marshals %q — the page cannot render it", field)
			continue
		}
		if !strings.Contains(page, "."+field) {
			t.Errorf("page never reads n.%s, so the spec line is missing it", field)
		}
	}

	// Cores and bytes are unitless numbers in the payload; the card has to
	// say which is which.
	for _, unit := range []string{"cores", "RAM", "disk"} {
		if !strings.Contains(page, unit) {
			t.Errorf("page is missing the spec unit wording %q", unit)
		}
	}
}

// The identity block is the answer to "which box is this?" — the part of
// the card a person reads before any number on it. As with the spec line,
// the key names come from state.Node's own JSON tags, so renaming a tag in
// Go and forgetting the page fails here rather than rendering "undefined".
func TestPageRendersTheDeviceIdentity(t *testing.T) {
	keys := marshalledKeys(t, state.Node{})
	page := string(uiHTML)

	for _, field := range []string{
		"displayName", "deviceVendor", "deviceModel", "deviceClass",
		"internalIP", "joinedAt",
	} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Node no longer marshals %q — the page cannot render it", field)
			continue
		}
		if !strings.Contains(page, "."+field) {
			t.Errorf("page never reads n.%s, so the device is less identified than it could be", field)
		}
	}
}

// Every chassis class the agent can report needs wording. A class with no
// entry would show the agent's raw vocabulary instead of a word a person
// would use.
func TestEveryChassisClassHasWording(t *testing.T) {
	page := string(uiHTML)
	for _, class := range []string{
		"laptop", "desktop", "mini-pc", "all-in-one", "server",
		"sbc", "embedded", "tablet", "stick-pc", "vm",
	} {
		if !strings.Contains(page, class) {
			t.Errorf("page has no wording for chassis class %q", class)
		}
	}
	if !strings.Contains(page, "unidentified device") {
		t.Error("page is missing the wording for a device with no usable DMI")
	}
	// The hint has to name the escape hatch, or an unidentifiable device is
	// a dead end for whoever is looking at it.
	if !strings.Contains(page, "k3s-dash/model") {
		t.Error("page never mentions the annotation that names an unidentified device")
	}
}

// The headline and the capacity panel answer "is it fine, and for how
// long" before anyone reads a single device.
func TestPageRendersTheFleetSummary(t *testing.T) {
	keys := marshalledKeys(t, state.Fleet{})
	page := string(uiHTML)

	for _, required := range []string{`id="head"`, `id="issues"`, `id="capacity"`} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q from the overview", required)
		}
	}
	for _, field := range []string{
		"cpuCores", "memTotalBytes", "cpuPercent", "memPercent",
		"hottestNode", "hottestC", "workloadsDegraded", "workloadsTotal", "series",
	} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Fleet no longer marshals %q — the page cannot render it", field)
			continue
		}
		if !strings.Contains(page, "fleet."+field) {
			t.Errorf("page never reads fleet.%s", field)
		}
	}
}

// Cordoned is Ready with a catch, and the catch is invisible unless said.
func TestPageReportsCordonedDevices(t *testing.T) {
	if _, ok := marshalledKeys(t, state.Node{})["cordoned"]; !ok {
		t.Fatal("state.Node no longer marshals cordoned")
	}
	page := string(uiHTML)
	if !strings.Contains(page, "n.cordoned") || !strings.Contains(page, "is cordoned") {
		t.Error("page never says that a device is cordoned")
	}
}

// Search and the chart are how one device is picked out of many.
func TestPageOffersSearchAndHistory(t *testing.T) {
	page := string(uiHTML)
	for _, required := range []string{`id="palette"`, `id="find"`, "ctrlKey", `id="chart"`, `id="metric"`, `id="range"`, "aria-pressed"} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q", required)
		}
	}
}

// A dashboard people actually look at needs a manual override of
// prefers-color-scheme, not just the OS default — someone reading it on a
// dim laptop in daylight shouldn't have to change their whole OS setting.
func TestPageOffersAThemeToggle(t *testing.T) {
	page := string(uiHTML)
	for _, required := range []string{`id="theme-auto"`, `id="theme-light"`, `id="theme-dark"`, "aria-pressed"} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q from the theme toggle", required)
		}
	}
	if !strings.Contains(page, "try { localStorage") {
		t.Error("page reads localStorage without a guard; it throws in a private window")
	}
	// "Light"/"Dark" pick a data-theme scope directly; "Auto" has to clear
	// that override rather than set a third value, or prefers-color-scheme
	// can never take back over once someone has touched the toggle.
	if !strings.Contains(page, "removeAttribute(\"data-theme\")") {
		t.Error("page never clears data-theme, so Auto cannot hand control back to the OS setting")
	}
}

// The fleet-wide Workloads section is the one place every workload is
// listed regardless of which device it landed on — the per-device pop-out
// only ever shows a slice of it — so it has to read every field
// state.Workload marshals.
func TestPageRendersAWorkloadsSection(t *testing.T) {
	keys := marshalledKeys(t, state.Workload{})
	page := string(uiHTML)

	if !strings.Contains(page, `id="workloads"`) {
		t.Error("page is missing the workloads section")
	}
	for _, field := range []string{"namespace", "name", "kind", "ready", "desired", "restarts", "healthy"} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Workload no longer marshals %q — the page cannot render it", field)
			continue
		}
		if !strings.Contains(page, "."+field) {
			t.Errorf("page never reads w.%s, so the workloads section is missing it", field)
		}
	}
}

// The placement answer — which device a pod is actually on — is the pod
// map plus the drawer, so together they read every field state.Pod
// marshals, the same way the device is checked against state.Node.
func TestPageRendersPodPlacement(t *testing.T) {
	keys := marshalledKeys(t, state.Pod{})
	page := string(uiHTML)

	for _, required := range []string{`id="map"`, `id="drawer"`} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q", required)
		}
	}
	for _, field := range []string{"namespace", "name", "node", "phase", "healthy", "restarts", "createdAt", "workload"} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Pod no longer marshals %q — the page cannot render it", field)
			continue
		}
		if !strings.Contains(page, "p."+field) {
			t.Errorf("page never reads p.%s, so pod placement is missing it", field)
		}
	}
}

// Quotas, limits, volumes and services have no other home on the page than
// the namespace drawer.
func TestNamespaceDrawerRendersItsContents(t *testing.T) {
	keys := marshalledKeys(t, state.Namespace{})
	page := string(uiHTML)
	for _, field := range []string{"podCount", "workloadCount", "unhealthyWorkloads", "quota", "limitRanges", "pvcs", "services"} {
		if _, ok := keys[field]; !ok {
			t.Errorf("state.Namespace no longer marshals %q", field)
			continue
		}
		if !strings.Contains(page, "ns."+field) {
			t.Errorf("page never reads ns.%s", field)
		}
	}
}

// A device opens its drawer from a real <button>, which brings keyboard
// and screen-reader support with it, and a refresh must not take the
// keyboard focus away from it.
func TestDevicesOpenADrawer(t *testing.T) {
	page := string(uiHTML)
	for _, required := range []string{`h("button", { class: "dev`, "showModal()", "openDevice(", "keepFocus("} {
		if !strings.Contains(page, required) {
			t.Errorf("page is missing %q from the device drawer", required)
		}
	}
}

// marshalledKeys is the JSON object a value produces, so tests can assert
// against the tags Go actually emits rather than against string literals
// that drift.
func marshalledKeys(t *testing.T, v any) map[string]any {
	t.Helper()
	blob, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal %T: %v", v, err)
	}
	var keys map[string]any
	if err := json.Unmarshal(blob, &keys); err != nil {
		t.Fatalf("unmarshal %T: %v", v, err)
	}
	return keys
}
