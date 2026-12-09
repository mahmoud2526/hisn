import com.hisn.app.filter.DnsPacket
import com.hisn.app.filter.FilterRules
import com.hisn.app.filter.Verdict
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class FilterTest {
    @Test fun rules() {
        assertEquals(Verdict.Block, FilterRules.verdict("www.pornhub.com"))
        assertEquals(Verdict.Block, FilterRules.verdict("cdn.xvideos.com."))
        assertEquals(Verdict.Block, FilterRules.verdict("somethingporn.net"))
        assertEquals(Verdict.Block, FilterRules.verdict("dns.google"))
        assertEquals(Verdict.Forward, FilterRules.verdict("www.essex.ac.uk"), "no false hit on essex")
        assertEquals(Verdict.Forward, FilterRules.verdict("github.com"))
        assertEquals(Verdict.Safe("forcesafesearch.google.com"), FilterRules.verdict("www.google.com.eg"))
        assertEquals(Verdict.Safe("restrictmoderate.youtube.com"), FilterRules.verdict("m.youtube.com"))
    }

    private fun queryPacket(name: String, type: Int = 1): ByteArray {
        val labels = name.split('.')
        val q = ArrayList<Byte>()
        listOf(0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0).forEach { q.add(it.toByte()) }
        for (l in labels) { q.add(l.length.toByte()); l.forEach { q.add(it.code.toByte()) } }
        listOf(0, 0, type, 0, 1).forEach { q.add(it.toByte()) }
        val dns = q.toByteArray()
        val p = ByteArray(28 + dns.size)
        p[0] = 0x45; p[9] = 17
        byteArrayOf(10, 111, 0, 2).copyInto(p, 12); byteArrayOf(10, 111, 0, 1).copyInto(p, 16)
        p[20] = 0x9c.toByte(); p[21] = 0x40; p[22] = 0; p[23] = 53
        dns.copyInto(p, 28)
        return p
    }

    @Test fun parseAndAnswer() {
        val pkt = queryPacket("www.pornhub.com")
        val q = assertNotNull(DnsPacket.parse(pkt, pkt.size))
        assertEquals("www.pornhub.com", q.name)
        assertEquals(1, q.qtype)
        val nx = DnsPacket.nxdomain(q)
        assertEquals(3, nx[3].toInt() and 0x0f, "rcode NXDOMAIN")
        val out = DnsPacket.wrapReply(q, nx)
        assertEquals(53, DnsPacket.u16(out, 20), "from port 53")
        assertEquals(0x9c40, DnsPacket.u16(out, 22), "back to the app's port")
        assertEquals(0, DnsPacket.checksum(out, 0, 20), "valid IPv4 header checksum")
        val a = DnsPacket.answerA(q, listOf(byteArrayOf(216.toByte(), 239.toByte(), 38, 120)))
        assertEquals(1, DnsPacket.u16(a, 6))
        assertTrue(DnsPacket.ipv4Answers(a, a.size).single().contentEquals(byteArrayOf(216.toByte(), 239.toByte(), 38, 120)))
    }
}
