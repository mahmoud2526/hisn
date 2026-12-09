package com.hisn.app.filter

import java.nio.ByteBuffer

/**
 * Minimal IPv4 + UDP + DNS handling for the website filter. Pure Kotlin (JVM-testable).
 * Only DNS packets ever reach the VPN (it routes just the fake DNS address), nothing else.
 */
object DnsPacket {
    class Query(
        val srcIp: ByteArray, val dstIp: ByteArray, val srcPort: Int, val dstPort: Int,
        val dns: ByteArray, val name: String, val qtype: Int,
    )

    const val TYPE_A = 1
    const val TYPE_AAAA = 28

    /** IPv4/UDP/DNS query → Query, or null for anything else. */
    fun parse(p: ByteArray, len: Int): Query? {
        if (len < 28 || (p[0].toInt() shr 4) != 4) return null
        val ihl = (p[0].toInt() and 0x0f) * 4
        if (p[9].toInt() != 17 || len < ihl + 8 + 12) return null // UDP only
        val srcPort = u16(p, ihl)
        val dstPort = u16(p, ihl + 2)
        if (dstPort != 53) return null
        val dns = p.copyOfRange(ihl + 8, len)
        if (u16(dns, 4) < 1) return null // QDCOUNT
        val (name, end) = readName(dns, 12) ?: return null
        if (end + 4 > dns.size) return null
        return Query(p.copyOfRange(12, 16), p.copyOfRange(16, 20), srcPort, dstPort, dns, name, u16(dns, end))
    }

    /** Reads a (non-compressed) question name → (name, offset after it). */
    fun readName(b: ByteArray, start: Int): Pair<String, Int>? {
        val sb = StringBuilder()
        var i = start
        while (i < b.size) {
            val n = b[i].toInt() and 0xff
            if (n == 0) return Pair(sb.toString(), i + 1)
            if (n and 0xc0 != 0 || i + 1 + n > b.size || sb.length > 255) return null
            if (sb.isNotEmpty()) sb.append('.')
            for (k in 1..n) sb.append((b[i + k].toInt() and 0xff).toChar())
            i += n + 1
        }
        return null
    }

    /** End of the first question (name + type + class). */
    private fun questionEnd(dns: ByteArray): Int = (readName(dns, 12)?.second ?: 12) + 4

    /** NXDOMAIN answer to [q]. */
    fun nxdomain(q: Query): ByteArray {
        val end = questionEnd(q.dns)
        val r = q.dns.copyOfRange(0, end)
        r[2] = ((r[2].toInt() and 0x01) or 0x80).toByte() // QR=1, keep RD
        r[3] = 0x83.toByte()                               // RA=1, RCODE=3
        setCounts(r, 1, 0)
        return r
    }

    /** Answer to [q] with the given IPv4 addresses (forced safe search). Empty list = NOERROR, no answer. */
    fun answerA(q: Query, ips: List<ByteArray>): ByteArray {
        val end = questionEnd(q.dns)
        val list = if (q.qtype == TYPE_A) ips else emptyList()
        val buf = ByteBuffer.allocate(end + list.size * 16)
        buf.put(q.dns, 0, end)
        for (ip in list) {
            buf.putShort(0xc00c.toShort()) // pointer to the question name
            buf.putShort(TYPE_A.toShort()); buf.putShort(1); buf.putInt(300); buf.putShort(4); buf.put(ip)
        }
        val r = buf.array()
        r[2] = ((r[2].toInt() and 0x01) or 0x80).toByte()
        r[3] = 0x80.toByte()
        setCounts(r, 1, list.size)
        return r
    }

    /** IPv4 addresses in the answer section of a DNS response. */
    fun ipv4Answers(resp: ByteArray, len: Int): List<ByteArray> {
        val out = ArrayList<ByteArray>()
        if (len < 12) return out
        val an = u16(resp, 6)
        var i = skipName(resp, 12, len) + 4
        repeat(an) {
            if (i >= len) return out
            i = skipName(resp, i, len)
            if (i + 10 > len) return out
            val type = u16(resp, i); val rdlen = u16(resp, i + 8)
            if (type == TYPE_A && rdlen == 4 && i + 14 <= len) out.add(resp.copyOfRange(i + 10, i + 14))
            i += 10 + rdlen
        }
        return out
    }

    /** A plain query for [host] with the same id as [q]. */
    fun queryFor(q: Query, host: String): ByteArray {
        val buf = ByteBuffer.allocate(12 + host.length + 2 + 4)
        buf.put(q.dns, 0, 2) // id
        buf.putShort(0x0100); buf.putShort(1); buf.putShort(0); buf.putShort(0); buf.putShort(0)
        for (label in host.split('.')) { buf.put(label.length.toByte()); buf.put(label.toByteArray(Charsets.US_ASCII)) }
        buf.put(0); buf.putShort(TYPE_A.toShort()); buf.putShort(1)
        return buf.array()
    }

    /** Wraps a DNS reply into IPv4/UDP going back to the asking app. */
    fun wrapReply(q: Query, dns: ByteArray, dnsLen: Int = dns.size): ByteArray {
        val total = 20 + 8 + dnsLen
        val p = ByteArray(total)
        p[0] = 0x45; p[2] = (total shr 8).toByte(); p[3] = total.toByte()
        p[6] = 0x40; p[8] = 64; p[9] = 17
        System.arraycopy(q.dstIp, 0, p, 12, 4) // from the fake DNS server…
        System.arraycopy(q.srcIp, 0, p, 16, 4) // …to the app
        val sum = checksum(p, 0, 20); p[10] = (sum shr 8).toByte(); p[11] = sum.toByte()
        p[20] = (q.dstPort shr 8).toByte(); p[21] = q.dstPort.toByte()
        p[22] = (q.srcPort shr 8).toByte(); p[23] = q.srcPort.toByte()
        p[24] = ((8 + dnsLen) shr 8).toByte(); p[25] = (8 + dnsLen).toByte() // UDP checksum 0 = none (allowed on IPv4)
        System.arraycopy(dns, 0, p, 28, dnsLen)
        return p
    }

    private fun skipName(b: ByteArray, start: Int, len: Int): Int {
        var i = start
        while (i < len) {
            val n = b[i].toInt() and 0xff
            if (n == 0) return i + 1
            if (n and 0xc0 == 0xc0) return i + 2
            i += n + 1
        }
        return len
    }

    private fun setCounts(r: ByteArray, qd: Int, an: Int) {
        r[4] = 0; r[5] = qd.toByte(); r[6] = (an shr 8).toByte(); r[7] = an.toByte()
        for (k in 8..11) r[k] = 0
    }

    fun u16(b: ByteArray, i: Int) = ((b[i].toInt() and 0xff) shl 8) or (b[i + 1].toInt() and 0xff)

    fun checksum(b: ByteArray, off: Int, len: Int): Int {
        var s = 0L
        var i = off
        while (i < off + len) { s += ((b[i].toInt() and 0xff) shl 8) or (b[i + 1].toInt() and 0xff); i += 2 }
        while (s shr 16 != 0L) s = (s and 0xffff) + (s shr 16)
        return (s.inv() and 0xffff).toInt()
    }
}
