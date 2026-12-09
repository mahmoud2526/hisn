package com.hisn.app.filter

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Website filter («فلتر المواقع»): a local VPN that sees DNS only.
 *  - The VPN routes just one fake address (10.111.0.1) and tells Android to use it as the DNS server,
 *    so ONLY DNS questions come in; all other traffic goes out normally (no slowdown, nothing inspected).
 *  - Each name goes through FilterRules: block (NXDOMAIN), force safe search, or forward to
 *    Cloudflare for Families (1.1.1.3 / 1.0.0.3), which also blocks adult sites.
 *  - Nothing is logged or stored: only a count of blocked names for the app's screen.
 * Turning it off: from Hisn, or from Android's VPN settings (always possible — Update 22).
 * Stronger: Android Settings → VPN → حصن → "Always-on VPN" + "Block connections without VPN".
 */
class HisnVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.hisn.app.filter.START"
        const val ACTION_STOP = "com.hisn.app.filter.STOP"
        private const val TAG = "HisnFilter"
        private const val FAKE_DNS = "10.111.0.1"
        private val UPSTREAM = listOf("1.1.1.3", "1.0.0.3")

        @Volatile var running = false
            private set
        val blocked = AtomicInteger(0)

        fun start(context: Context) {
            context.startService(Intent(context, HisnVpnService::class.java).setAction(ACTION_START))
        }

        fun stop(context: Context) {
            context.startService(Intent(context, HisnVpnService::class.java).setAction(ACTION_STOP))
        }
    }

    private var tun: ParcelFileDescriptor? = null
    private var reader: Thread? = null
    private val pool = Executors.newFixedThreadPool(4)

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            shutdown()
            stopSelf()
            return START_NOT_STICKY
        }
        if (!running) startTunnel()
        return START_STICKY
    }

    // Android starts us itself when "Always-on VPN" is set.
    override fun onRevoke() {
        shutdown()
        super.onRevoke()
    }

    override fun onDestroy() {
        shutdown()
        pool.shutdownNow()
        super.onDestroy()
    }

    private fun startTunnel() {
        val pfd = try {
            val b = Builder()
                .setSession("حصن")
                .setMtu(1500)
                .addAddress("10.111.0.2", 32)
                .addDnsServer(FAKE_DNS)
                .addRoute(FAKE_DNS, 32) // only DNS to our fake server enters the tunnel
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) b.setBlocking(true)
            b.establish()
        } catch (e: Exception) {
            Log.w(TAG, "establish failed", e); null
        } ?: run { running = false; return }
        tun = pfd
        running = true
        val input = FileInputStream(pfd.fileDescriptor)
        val output = FileOutputStream(pfd.fileDescriptor)
        reader = Thread({
            val buf = ByteArray(32767)
            try {
                while (running) {
                    val n = input.read(buf)
                    if (n <= 0) { Thread.sleep(20); continue } // non-blocking tunnel (Android 8–9)
                    val q = DnsPacket.parse(buf, n) ?: continue
                    pool.execute { answer(q, output) }
                }
            } catch (e: Exception) {
                if (running) Log.w(TAG, "tunnel read stopped", e)
            }
        }, "hisn-filter").also { it.start() }
    }

    private fun answer(q: DnsPacket.Query, out: FileOutputStream) {
        val reply: ByteArray? = when (val v = FilterRules.verdict(q.name)) {
            is Verdict.Block -> { blocked.incrementAndGet(); DnsPacket.nxdomain(q) }
            is Verdict.Safe -> {
                val resp = ask(DnsPacket.queryFor(q, v.host))
                DnsPacket.answerA(q, if (resp != null) DnsPacket.ipv4Answers(resp.first, resp.second) else emptyList())
            }
            is Verdict.Forward -> ask(q.dns)?.let { it.first.copyOf(it.second) }
        }
        if (reply == null) return // no answer: the app retries
        val packet = DnsPacket.wrapReply(q, reply)
        synchronized(out) { try { out.write(packet) } catch (e: Exception) { /* tunnel closed */ } }
    }

    /** Sends a DNS message to the family DNS (outside the tunnel) → (bytes, length) or null. */
    private fun ask(dns: ByteArray): Pair<ByteArray, Int>? {
        for (host in UPSTREAM) {
            try {
                DatagramSocket().use { s ->
                    protect(s) // never loop back into our own VPN
                    s.soTimeout = 2500
                    s.send(DatagramPacket(dns, dns.size, InetAddress.getByName(host), 53))
                    val buf = ByteArray(4096)
                    val p = DatagramPacket(buf, buf.size)
                    s.receive(p)
                    return Pair(buf, p.length)
                }
            } catch (e: Exception) { /* try the next server */ }
        }
        return null
    }

    private fun shutdown() {
        running = false
        try { tun?.close() } catch (e: Exception) {}
        tun = null
        reader?.interrupt()
        reader = null
    }
}
