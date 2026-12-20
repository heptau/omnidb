<?xml version="1.0" encoding="utf-8"?>
<!-- Renders the OmniDB RSS feeds (docs/<lang>/whats_new.xml) in a browser that
     supports XSLT. Feed readers ignore it. All texts come from the feed itself,
     so one stylesheet serves every language. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
<xsl:output method="html" version="5.0" encoding="utf-8" indent="yes"/>
<xsl:template match="/rss">
<html>
<xsl:attribute name="lang"><xsl:value-of select="channel/language"/></xsl:attribute>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title><xsl:value-of select="channel/title"/></title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1c2733;--muted:#5b6b7b;--line:#d9e0e7;--accent:#1f5fae;--card:#f5f8fb}
@media (prefers-color-scheme:dark){:root{--bg:#10161d;--fg:#e4eaf0;--muted:#97a6b5;--line:#2a3642;--accent:#6fb1ff;--card:#18212b}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2rem 1.2rem 4rem}
a{color:var(--accent)}
h1{display:flex;align-items:center;gap:.6rem;font-size:1.6rem;margin:0 0 .4rem}
h1 svg{width:1.6rem;height:1.6rem;flex:none;color:#f26522}
.lead{color:var(--muted);margin:0 0 1.5rem}
article{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:1rem 1.3rem;margin:0 0 1.2rem}
article h2{font-size:1.2rem;margin:0}
time{color:var(--muted);font-size:.85rem}
code{font-size:.9em;background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:0 .3em}
ul{padding-left:1.2rem}li{margin:.5rem 0}
</style>
</head>
<body>
<main>
<h1>
<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="19" r="2.2"/><path d="M3 10.5v3.2a7.3 7.3 0 0 1 7.3 7.3h3.2A10.5 10.5 0 0 0 3 10.5z"/><path d="M3 3.5v3.2A14.3 14.3 0 0 1 17.3 21h3.2A17.5 17.5 0 0 0 3 3.5z"/></svg>
<xsl:value-of select="channel/title"/>
</h1>
<p class="lead"><xsl:value-of select="channel/description"/> <a><xsl:attribute name="href"><xsl:value-of select="channel/link"/></xsl:attribute><xsl:value-of select="channel/link"/></a></p>
<xsl:for-each select="channel/item">
<article>
<h2><a><xsl:attribute name="href"><xsl:value-of select="link"/></xsl:attribute><xsl:value-of select="title"/></a></h2>
<time><xsl:value-of select="substring(pubDate,6,11)"/></time>
<div><xsl:value-of select="description" disable-output-escaping="yes"/></div>
</article>
</xsl:for-each>
</main>
</body>
</html>
</xsl:template>
</xsl:stylesheet>
