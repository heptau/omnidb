// gen_whats_new generates the "What's New" documentation pages and RSS feeds
// from docs/whats_new.json:
//
//	docs/<lang>/whats_new.html   the page (header, navigation and footer are
//	                             taken from docs/<lang>/security.html)
//	docs/<lang>/whats_new.xml    RSS 2.0 feed (styled by docs/assets/rss.xsl)
//
// Usage (from the repository root, stdlib only):
//
//	go run scripts/gen_whats_new.go                 write the files
//	go run scripts/gen_whats_new.go -check          fail if files are stale, a
//	                                                language is missing, or the
//	                                                current VERSION has no entry
//	go run scripts/gen_whats_new.go -version 5.7.0  fail if that release has no
//	                                                entry in every language
//	                                                (used by prepare_release.sh)
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const siteURL = "https://www.omnidb.net"

var langs = []string{"en", "cs", "de", "es", "fr", "it", "pt"}

type langText struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

type item struct {
	Icon string              `json:"icon"`
	T    map[string]langText `json:"t"`
}

type release struct {
	Version string `json:"version"`
	Date    string `json:"date"`
	Items   []item `json:"items"`
}

type data struct {
	Releases []release `json:"releases"`
}

// ui holds the few strings the generator itself adds, per language.
type ui struct {
	Nav, H1, Desc, Intro, RSS, Full, FeedDesc string
}

var uiText = map[string]ui{
	"en": {"What's New", "What's New", "What changed in each OmniDB release: new features, improvements and fixes, with an RSS feed.",
		"What changed in each OmniDB release. For every detail see the", "RSS feed", "full list of changes on GitHub", "What's new in OmniDB releases. Subscribe by copying this feed's address into your RSS reader."},
	"cs": {"Novinky", "Novinky", "Co přinesla která verze OmniDB: nové funkce, vylepšení a opravy, s kanálem RSS.",
		"Co se změnilo v jednotlivých verzích OmniDB. Všechny podrobnosti najdete v", "Kanál RSS", "úplném seznamu změn na GitHubu", "Novinky ve verzích OmniDB. Odebírejte zkopírováním adresy tohoto kanálu do čtečky RSS."},
	"de": {"Neuigkeiten", "Neuigkeiten", "Was sich in jeder OmniDB-Version geändert hat: neue Funktionen, Verbesserungen und Korrekturen, mit RSS-Feed.",
		"Was sich in den einzelnen OmniDB-Versionen geändert hat. Alle Einzelheiten stehen in der", "RSS-Feed", "vollständigen Änderungsliste auf GitHub", "Neuigkeiten in OmniDB-Versionen. Abonnieren Sie, indem Sie die Adresse dieses Feeds in Ihren RSS-Reader kopieren."},
	"es": {"Novedades", "Novedades", "Qué cambió en cada versión de OmniDB: nuevas funciones, mejoras y correcciones, con canal RSS.",
		"Qué cambió en cada versión de OmniDB. Todos los detalles están en la", "Canal RSS", "lista completa de cambios en GitHub", "Novedades de las versiones de OmniDB. Suscríbase copiando la dirección de este canal en su lector RSS."},
	"fr": {"Nouveautés", "Nouveautés", "Ce qui a changé dans chaque version d’OmniDB : nouvelles fonctions, améliorations et corrections, avec flux RSS.",
		"Ce qui a changé dans chaque version d’OmniDB. Tous les détails figurent dans la", "Flux RSS", "liste complète des changements sur GitHub", "Nouveautés des versions d’OmniDB. Abonnez-vous en copiant l’adresse de ce flux dans votre lecteur RSS."},
	"it": {"Novità", "Novità", "Cosa è cambiato in ogni versione di OmniDB: nuove funzioni, miglioramenti e correzioni, con feed RSS.",
		"Cosa è cambiato in ogni versione di OmniDB. Tutti i dettagli sono nella", "Feed RSS", "lista completa delle modifiche su GitHub", "Novità delle versioni di OmniDB. Iscriviti copiando l’indirizzo di questo feed nel tuo lettore RSS."},
	"pt": {"Novidades", "Novidades", "O que mudou em cada versão do OmniDB: novas funcionalidades, melhorias e correções, com feed RSS.",
		"O que mudou em cada versão do OmniDB. Todos os detalhes estão na", "Feed RSS", "lista completa de alterações no GitHub", "Novidades das versões do OmniDB. Subscreva copiando o endereço deste feed para o seu leitor RSS."},
}

func die(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "gen_whats_new: "+format+"\n", a...)
	os.Exit(1)
}

func must[T any](v T, err error) T {
	if err != nil {
		die("%v", err)
	}
	return v
}

func main() {
	check := flag.Bool("check", false, "verify instead of writing")
	version := flag.String("version", "", "require an entry for this release in every language")
	flag.Parse()

	root := "."
	if _, err := os.Stat("docs/whats_new.json"); err != nil {
		die("run from the repository root (docs/whats_new.json not found)")
	}

	var d data
	if err := json.Unmarshal(must(os.ReadFile(filepath.Join(root, "docs/whats_new.json"))), &d); err != nil {
		die("docs/whats_new.json: %v", err)
	}
	validate(d)

	want := *version
	if want == "" && *check {
		want = strings.TrimSpace(strings.ReplaceAll(string(must(os.ReadFile("VERSION"))), "\r", ""))
	}
	if want != "" {
		found := false
		for _, r := range d.Releases {
			if r.Version == want {
				found = true
			}
		}
		if !found {
			die("docs/whats_new.json has no entry for release %s.\nAdd it (all 7 languages) before releasing, then run: make docs-news", want)
		}
	}
	if *version != "" && !*check {
		// Verification only: prepare_release.sh regenerates afterwards.
		return
	}

	stale := false
	write := func(path, content string) {
		if *check {
			cur, err := os.ReadFile(path)
			if err != nil || string(cur) != content {
				fmt.Fprintf(os.Stderr, "stale: %s\n", path)
				stale = true
			}
			return
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			die("%v", err)
		}
	}
	for _, lang := range langs {
		write(fmt.Sprintf("docs/%s/whats_new.html", lang), renderPage(lang, d))
		write(fmt.Sprintf("docs/%s/whats_new.xml", lang), renderFeed(lang, d))
	}
	if stale {
		die("generated What's New files are out of date. Run: make docs-news")
	}
}

var versionRe = regexp.MustCompile(`^\d+\.\d+\.\d+$`)

func validate(d data) {
	if len(d.Releases) == 0 {
		die("no releases")
	}
	seen := map[string]bool{}
	var prev string
	for _, r := range d.Releases {
		if !versionRe.MatchString(r.Version) {
			die("bad version %q", r.Version)
		}
		if seen[r.Version] {
			die("duplicate release %s", r.Version)
		}
		seen[r.Version] = true
		if _, err := time.Parse("2006-01-02", r.Date); err != nil {
			die("release %s: bad date %q", r.Version, r.Date)
		}
		if prev != "" && r.Date > prev {
			die("release %s is newer than the one above it: keep the newest release first", r.Version)
		}
		prev = r.Date
		if len(r.Items) == 0 {
			die("release %s has no items", r.Version)
		}
		for i, it := range r.Items {
			if it.Icon == "" {
				die("release %s item %d: missing icon", r.Version, i+1)
			}
			for _, l := range langs {
				t := it.T[l]
				if strings.TrimSpace(t.Title) == "" || strings.TrimSpace(t.Text) == "" {
					die("release %s item %d: missing %q translation", r.Version, i+1, l)
				}
			}
			for l := range it.T {
				if _, ok := uiText[l]; !ok {
					die("release %s item %d: unknown language %q", r.Version, i+1, l)
				}
			}
		}
	}
}

var (
	titleRe    = regexp.MustCompile(`<title>(.*?)</title>`)
	descRe     = regexp.MustCompile(`(<meta name="description" content=")[^"]*(">)`)
	ogDescRe   = regexp.MustCompile(`(<meta property="og:description" content=")[^"]*(">)`)
	ogTitleRe  = regexp.MustCompile(`(<meta property="og:title" content=")[^"]*(">)`)
	crumbRe    = regexp.MustCompile(`("position": 3, "name": ")[^"]*(")`)
	llmsLinkRe = regexp.MustCompile(`(?m)^(\t<link rel="alternate" type="text/plain" title="llms.txt"[^\n]*\n)`)
)

func renderPage(lang string, d data) string {
	u := uiText[lang]
	shell := string(must(os.ReadFile(fmt.Sprintf("docs/%s/security.html", lang))))
	bodyAt := strings.Index(shell, "<body>")
	mainAt := strings.Index(shell, "<main>\n")
	endAt := strings.Index(shell, "\t\t</main>")
	if bodyAt < 0 || mainAt < 0 || endAt < 0 {
		die("docs/%s/security.html: unexpected layout", lang)
	}
	head, nav := shell[:bodyAt], shell[bodyAt:mainAt]

	m := titleRe.FindStringSubmatch(head)
	suffix := m[1][strings.LastIndex(m[1], " – ")+len(" – "):]

	head = strings.ReplaceAll(head, "security.html", "whats_new.html")
	head = titleRe.ReplaceAllLiteralString(head, "<title>"+html.EscapeString(u.H1)+" – "+suffix+"</title>")
	head = descRe.ReplaceAllString(head, "${1}"+html.EscapeString(u.Desc)+"${2}")
	head = ogDescRe.ReplaceAllString(head, "${1}"+html.EscapeString(u.Desc)+"${2}")
	head = ogTitleRe.ReplaceAllString(head, "${1}"+html.EscapeString(u.H1)+" - "+suffix+"${2}")
	head = crumbRe.ReplaceAllString(head, "${1}"+u.H1+"${2}")
	head = llmsLinkRe.ReplaceAllString(head, "${1}\t<link rel=\"alternate\" type=\"application/rss+xml\" title=\""+html.EscapeString(u.H1)+" – OmniDB\" href=\"whats_new.xml\">\n")

	nav = strings.Replace(nav, `<a href="whats_new.html">`, `<a href="whats_new.html" class="active">`, 1)
	nav = strings.Replace(nav, `<a href="security.html" class="active">`, `<a href="security.html">`, 1)
	if !strings.Contains(nav, `href="whats_new.html" class="active"`) {
		die("docs/%s/security.html: navigation has no whats_new.html link; add it to every page first", lang)
	}

	var b strings.Builder
	b.WriteString("<main>\n")
	fmt.Fprintf(&b, "\t\t<h1>%s</h1>\n", html.EscapeString(u.H1))
	fmt.Fprintf(&b, "<p>%s <a href=\"https://github.com/heptau/omnidb/blob/master/CHANGELOG.md\" target=\"_blank\" rel=\"noopener\">%s</a>. <a class=\"wn-rss\" href=\"whats_new.xml\" type=\"application/rss+xml\">%s</a></p>\n",
		html.EscapeString(u.Intro), html.EscapeString(u.Full), html.EscapeString(u.RSS))
	for _, r := range d.Releases {
		fmt.Fprintf(&b, "<h2 id=\"v%s\">OmniDB %s <time datetime=\"%s\" class=\"wn-date\">%s</time></h2>\n<ul class=\"whats-new\">\n", r.Version, r.Version, r.Date, r.Date)
		for _, it := range r.Items {
			t := it.T[lang]
			fmt.Fprintf(&b, "<li><span class=\"wn-icon\" aria-hidden=\"true\">%s</span><strong>%s</strong>: %s</li>\n", it.Icon, html.EscapeString(t.Title), t.Text)
		}
		b.WriteString("</ul>\n")
	}
	return head + nav + b.String() + shell[endAt:]
}

func renderFeed(lang string, d data) string {
	u := uiText[lang]
	var b strings.Builder
	pageURL := fmt.Sprintf("%s/%s/whats_new.html", siteURL, lang)
	b.WriteString("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n")
	b.WriteString("<?xml-stylesheet type=\"text/xsl\" href=\"../assets/rss.xsl\"?>\n")
	b.WriteString("<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\"><channel>\n")
	fmt.Fprintf(&b, "<title>OmniDB – %s</title>\n<link>%s</link>\n<description>%s</description>\n<language>%s</language>\n",
		html.EscapeString(u.H1), pageURL, html.EscapeString(u.FeedDesc), lang)
	fmt.Fprintf(&b, "<lastBuildDate>%s</lastBuildDate>\n", rfc822(d.Releases[0].Date))
	fmt.Fprintf(&b, "<image><url>%s/assets/omnidb_logo.png</url><title>OmniDB</title><link>%s</link></image>\n", siteURL, pageURL)
	fmt.Fprintf(&b, "<atom:link href=\"%s/%s/whats_new.xml\" rel=\"self\" type=\"application/rss+xml\"/>\n", siteURL, lang)
	for _, r := range d.Releases {
		fmt.Fprintf(&b, "<item><title>OmniDB %s</title><link>%s#v%s</link><guid isPermaLink=\"false\">omnidb-%s</guid><pubDate>%s</pubDate><description><![CDATA[<ul>\n",
			r.Version, pageURL, r.Version, r.Version, rfc822(r.Date))
		for _, it := range r.Items {
			t := it.T[lang]
			fmt.Fprintf(&b, "<li>%s <strong>%s</strong>: %s</li>\n", it.Icon, html.EscapeString(t.Title), t.Text)
		}
		b.WriteString("</ul>]]></description></item>\n")
	}
	b.WriteString("</channel></rss>\n")
	return b.String()
}

func rfc822(date string) string {
	return must(time.Parse("2006-01-02", date)).Format("Mon, 02 Jan 2006 15:04:05 +0000")
}
