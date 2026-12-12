// beacon-tailnet puts BEacon (and only BEacon) on the owner's Tailscale network.
//
// Jibo's 3.10 kernel can't run tailscaled's TUN device, and tailscaled's userspace mode forwards every
// tailnet connection to localhost, which would expose DevTools and the service pages and make every visitor
// look local to BEacon (no password). This uses Tailscale's tsnet library instead: the tailnet sees one
// port, 8123, proxied to BEacon with X-Forwarded-For set to the visitor's tailnet address, so BEacon treats
// them as a remote device. BEacon starts and stops it, and reads -status for the sign-in link and address.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"tailscale.com/tsnet"
)

type status struct {
	State   string `json:"state"`             // Tailscale's backend state: NeedsLogin, Starting, Running, ...
	AuthURL string `json:"authUrl,omitempty"` // where the owner signs in, while NeedsLogin
	IP      string `json:"ip,omitempty"`      // Jibo's tailnet IPv4 address
	DNSName string `json:"dnsName,omitempty"` // e.g. jibo.tail1234.ts.net
	Tailnet string `json:"tailnet,omitempty"`
	Updated string `json:"updated"`
}

func main() {
	dir := flag.String("dir", "", "state directory")
	hostname := flag.String("hostname", "jibo", "name on the tailnet")
	target := flag.String("target", "http://127.0.0.1:8123", "BEacon")
	statusFile := flag.String("status", "", "status JSON file to keep up to date")
	flag.Parse()
	if *dir == "" || *statusFile == "" {
		log.Fatal("-dir and -status are required")
	}
	if err := os.MkdirAll(*dir, 0700); err != nil {
		log.Fatal(err)
	}
	srv := &tsnet.Server{Dir: *dir, Hostname: *hostname, Logf: func(string, ...any) {}, UserLogf: log.Printf}
	defer srv.Close()
	if err := srv.Start(); err != nil {
		log.Fatal(err)
	}
	ln, err := srv.Listen("tcp", ":8123")
	if err != nil {
		log.Fatal(err)
	}
	to, _ := url.Parse(*target)
	proxy := &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
		r.SetURL(to)
		r.Out.Host = r.In.Host
		host, _, _ := net.SplitHostPort(r.In.RemoteAddr)
		r.Out.Header.Set("X-Forwarded-For", host) // replaces anything the visitor sent
		r.Out.Header.Set("X-Beacon-Tailnet", "1")
	}, Transport: &http.Transport{DisableKeepAlives: true}} // one loopback socket per request: BEacon reads the visitor's address per socket
	go func() { log.Fatal(http.Serve(ln, proxy)) }()

	lc, err := srv.LocalClient()
	if err != nil {
		log.Fatal(err)
	}
	last := ""
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		st, err := lc.StatusWithoutPeers(ctx)
		cancel()
		s := status{State: "Starting"}
		if err == nil {
			s.State, s.AuthURL = st.BackendState, st.AuthURL
			if st.CurrentTailnet != nil {
				s.Tailnet = st.CurrentTailnet.Name
			}
			for _, ip := range st.TailscaleIPs {
				if ip.Is4() {
					s.IP = ip.String()
				}
			}
			if st.Self != nil && s.State == "Running" {
				s.DNSName = trimDot(st.Self.DNSName)
			}
		}
		key, _ := json.Marshal(s)
		if string(key) != last { // write only on change, so the SD card isn't rewritten every 2 s
			last = string(key)
			s.Updated = time.Now().UTC().Format(time.RFC3339)
			b, _ := json.Marshal(s)
			tmp := filepath.Join(filepath.Dir(*statusFile), ".tailnet-status.tmp")
			if os.WriteFile(tmp, b, 0644) == nil {
				os.Rename(tmp, *statusFile)
			}
		}
		time.Sleep(2 * time.Second)
	}
}

func trimDot(s string) string {
	if len(s) > 0 && s[len(s)-1] == '.' {
		return s[:len(s)-1]
	}
	return s
}
