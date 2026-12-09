package com.hisn.app.filter

/**
 * What the website filter does with one DNS name. Pure Kotlin (unit-tested on the JVM).
 *
 *  BLOCK       → NXDOMAIN (the site "doesn't exist" on this phone)
 *  SAFE(host)  → answer with the IPs of [host] (forced safe search: Google, YouTube, Bing, DuckDuckGo)
 *  FORWARD     → ask the family DNS upstream (Cloudflare for Families 1.1.1.3), which blocks adult
 *                sites too — two layers: our list first, then theirs.
 */
sealed class Verdict {
    object Forward : Verdict()
    object Block : Verdict()
    data class Safe(val host: String) : Verdict()
}

object FilterRules {
    // Known adult sites (the shared blocklist from the server will extend this — blocklist_sync.dart).
    private val BLOCKED = setOf(
        "pornhub.com", "xvideos.com", "xnxx.com", "xhamster.com", "redtube.com", "youporn.com", "tube8.com",
        "spankbang.com", "eporner.com", "txxx.com", "hqporner.com", "porntrex.com", "beeg.com", "tnaflix.com",
        "motherless.com", "youjizz.com", "drtuber.com", "sunporno.com", "4tube.com", "porn.com", "fapello.com",
        "onlyfans.com", "fansly.com", "chaturbate.com", "stripchat.com", "bongacams.com", "camsoda.com",
        "livejasmin.com", "cam4.com", "myfreecams.com", "brazzers.com", "realitykings.com", "bangbros.com",
        "nhentai.net", "hanime.tv", "rule34.xxx", "e-hentai.org", "exhentai.org", "hentaihaven.xxx",
        "xxxi.porn", "erome.com", "thothub.to", "sxyprn.com", "porn300.com", "pornone.com", "noodlemagazine.com",
        // stranger video chat (always blocked — Update 3)
        "omegle.com", "ome.tv", "chatroulette.com", "camsurf.com", "chatrandom.com", "emeraldchat.com", "monkey.app",
    )

    // Words that only appear in adult domain names. Whole-label checks avoid "essex"/"sussex".
    private val WORDS = listOf("porn", "xxx", "hentai", "xvideo", "xnxx", "xhamster", "nsfw", "camgirl", "sexcam", "redtube", "youporn")

    // Encrypted DNS of browsers would skip the filter: block the resolvers' names so browsers fall back.
    private val DOH = setOf(
        "dns.google", "dns.google.com", "cloudflare-dns.com", "mozilla.cloudflare-dns.com", "one.one.one.one",
        "dns.quad9.net", "dns9.quad9.net", "doh.opendns.com", "dns.adguard.com", "dns.adguard-dns.com",
        "doh.cleanbrowsing.org", "dns.nextdns.io", "doh.mullvad.net", "dns.controld.com",
        // Firefox canary: NXDOMAIN here = "don't turn on DNS-over-HTTPS"
        "use-application-dns.net",
    )

    private val GOOGLE = Regex("^(www\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?$")
    private val YOUTUBE = setOf("www.youtube.com", "m.youtube.com", "youtube.com", "youtubei.googleapis.com",
        "youtube.googleapis.com", "www.youtube-nocookie.com")

    fun verdict(rawName: String): Verdict {
        val name = rawName.lowercase().trimEnd('.')
        if (name.isEmpty()) return Verdict.Forward
        if (name in DOH) return Verdict.Block
        if (GOOGLE.matches(name)) return Verdict.Safe("forcesafesearch.google.com")
        if (name in YOUTUBE) return Verdict.Safe("restrictmoderate.youtube.com")
        if (name == "www.bing.com" || name == "bing.com") return Verdict.Safe("strict.bing.com")
        if (name == "duckduckgo.com" || name == "www.duckduckgo.com") return Verdict.Safe("safe.duckduckgo.com")
        // the name or any parent domain in the list: m.pornhub.com, a.b.xvideos.com …
        var d = name
        while (true) {
            if (d in BLOCKED) return Verdict.Block
            val dot = d.indexOf('.')
            if (dot < 0) break
            d = d.substring(dot + 1)
        }
        for (label in name.split('.')) for (w in WORDS) if (label.contains(w)) return Verdict.Block
        if (name.endsWith(".xxx") || name.endsWith(".porn") || name.endsWith(".adult") || name.endsWith(".sex")) return Verdict.Block
        return Verdict.Forward
    }
}
