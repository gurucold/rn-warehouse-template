package expo.modules.warehousewifi

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.Proxy
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * The warehouse server's private address over the Wi-Fi network (WH-700, spec step 11a).
 *
 * When the Wi-Fi has no internet and mobile data is on, Android makes mobile data the default network, and a plain
 * request to the server's private address leaves over mobile data and fails. This module finds the Wi-Fi (or Ethernet)
 * network with a listening callback (`registerNetworkCallback`, which needs only ACCESS_NETWORK_STATE, already held) and
 * sends just the requests to the private address through that network's own sockets. The process is never bound to a
 * network (`bindProcessToNetwork` is not used) and no network is requested, so the rest of the app follows the phone and
 * no permission is added.
 *
 * Limits: http only, the host an RFC 1918 IPv4 literal inside the subnet of a Wi-Fi or Ethernet network the phone has,
 * port 1024 to 65535 (as `parseLanOrigin` in src/config/lanAddress.ts). No redirect is followed, no cookie is kept or sent,
 * no proxy is used. Nothing here logs an address.
 *
 * Everything that comes back is treated as hostile until the app has checked it: a body larger than `MAX_BODY_BYTES` is
 * refused without being read into memory, and no text of the answer reaches JavaScript as a string or an object key (the
 * Expo bridge reads strings that start with its own marker as references to native objects): the headers travel as
 * UTF-8 bytes of a JSON array of [name, value] pairs, the body as bytes, the status as a number.
 */
class WarehouseWifiModule : Module() {
  private class Seen(val transport: String, val link: LinkProperties?)

  /** Guards `networks`, `waiting`, `calls`, `running`, `lostWhileStarting` and `lastSent` together. */
  private val lock = Any()
  private val networks = ConcurrentHashMap<Network, Seen>()
  private val clients = ConcurrentHashMap<Network, OkHttpClient>()
  private val calls = HashMap<String, Call>()
  /**
   * Requests JavaScript announced (`open`) and `request` has not handed to OkHttp yet, with whether JavaScript stopped
   * them meanwhile. An id leaves when its request starts or is refused, so the map holds only requests on their way in.
   */
  private val waiting = HashMap<String, Boolean>()
  /** False once the module is destroyed: nothing starts after that, and no late network callback is kept. */
  private var running = true
  /** Networks lost while `start()` reads the ones already there, so that reading never brings a lost one back. */
  private var lostWhileStarting: MutableSet<Network>? = null
  private var callback: ConnectivityManager.NetworkCallback? = null
  private var lastSent: Map<String, String>? = null

  // React Native's own client settings: no time limits here (the app's code ends a request by aborting it).
  private val base: OkHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(0, TimeUnit.MILLISECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .writeTimeout(0, TimeUnit.MILLISECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
      .proxy(Proxy.NO_PROXY)
      .build()
  }

  override fun definition() = ModuleDefinition {
    Name("WarehouseWifi")

    Events("onChange")

    OnCreate {
      start()
    }

    OnDestroy {
      stop()
    }

    /** The Wi-Fi or Ethernet network the phone has, as `{ type, ipAddress, subnet }`, or null. */
    Function("current") {
      snapshot()
    }

    /** Announces a request before `request` is called, so a `cancel` that comes first is never lost. False once destroyed. */
    Function("open") { id: String ->
      synchronized(lock) {
        if (running) waiting[id] = false
        running
      }
    }

    AsyncFunction("request") { id: String, url: String, method: String, headers: Map<String, String>, body: ByteArray?, promise: Promise ->
      send(id, url, method, headers, body, promise)
    }

    Function("cancel") { id: String ->
      synchronized(lock) {
        val call = calls.remove(id)
        if (call != null) call.cancel()
        // Not handed to OkHttp yet: it never will be. An id that is neither waiting nor running is over already.
        else if (waiting.containsKey(id)) waiting[id] = true
      }
      Unit
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The networks
  // ---------------------------------------------------------------------------------------------------------------

  private fun connectivity(): ConnectivityManager? =
    appContext.reactContext?.applicationContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

  private fun transportOf(capabilities: NetworkCapabilities?): String? = when {
    capabilities == null -> null
    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> null
    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
    capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
    else -> null
  }

  private fun start() {
    val manager = connectivity() ?: return
    // Wi-Fi or Ethernet, with or without internet: a Wi-Fi that lost the internet is the one wanted here.
    val request = NetworkRequest.Builder()
      .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
      .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
      .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      .build()
    val listener = object : ConnectivityManager.NetworkCallback() {
      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
        val transport = transportOf(capabilities)
        if (transport == null) forget(network) else note(network, transport, networks[network]?.link ?: manager.getLinkProperties(network))
      }

      override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
        val transport = networks[network]?.transport ?: transportOf(manager.getNetworkCapabilities(network)) ?: return
        note(network, transport, linkProperties)
      }

      override fun onLost(network: Network) {
        forget(network)
      }
    }
    synchronized(lock) {
      if (!running) return
      lostWhileStarting = HashSet()
    }
    try {
      manager.registerNetworkCallback(request, listener)
    } catch (ignored: RuntimeException) {
      // Too many callbacks or no service: without the callback no request is sent here (`networkFor` finds none).
      synchronized(lock) { lostWhileStarting = null }
      return
    }
    // `stop()` may have run since the check above: then it saw no callback, and this one is taken off here.
    val kept = synchronized(lock) {
      if (running) callback = listener
      running
    }
    if (!kept) {
      try {
        manager.unregisterNetworkCallback(listener)
      } catch (ignored: RuntimeException) {
        // Already gone.
      }
      return
    }
    // The networks there already, so the first question gets an answer before the first callback arrives. A network
    // the callback has seen (or lost) in the meantime keeps what the callback said.
    @Suppress("DEPRECATION")
    val present: Array<Network> = try { manager.allNetworks } catch (ignored: RuntimeException) { emptyArray() }
    val found = present.mapNotNull { network ->
      val transport = transportOf(manager.getNetworkCapabilities(network)) ?: return@mapNotNull null
      network to Seen(transport, manager.getLinkProperties(network))
    }
    synchronized(lock) {
      val lost = lostWhileStarting.orEmpty()
      lostWhileStarting = null
      if (!running) return
      for ((network, seen) in found) if (network !in lost) networks.putIfAbsent(network, seen)
      publishLocked()
    }
  }

  private fun stop() {
    val listener: ConnectivityManager.NetworkCallback?
    synchronized(lock) {
      running = false
      listener = callback
      callback = null
      // A request on its way in is refused when it arrives; one already sent is ended.
      waiting.clear()
      for (call in calls.values) call.cancel()
      calls.clear()
      networks.clear()
      clients.clear()
    }
    if (listener == null) return
    try {
      connectivity()?.unregisterNetworkCallback(listener)
    } catch (ignored: RuntimeException) {
      // Already gone.
    }
  }

  private fun note(network: Network, transport: String, link: LinkProperties?) {
    synchronized(lock) {
      if (!running) return
      networks[network] = Seen(transport, link)
      publishLocked()
    }
  }

  private fun forget(network: Network) {
    synchronized(lock) {
      lostWhileStarting?.add(network)
      networks.remove(network)
      clients.remove(network)
      if (running) publishLocked()
    }
  }

  /** The first private IPv4 address of a network with its prefix, or null. */
  private fun privateAddressOf(link: LinkProperties?): Pair<Inet4Address, Int>? {
    for (address in link?.linkAddresses ?: return null) {
      val ip = address.address as? Inet4Address ?: continue
      val prefix = address.prefixLength
      if (prefix in 8..30 && isPrivate(ip.address)) return ip to prefix
    }
    return null
  }

  private fun snapshot(): Map<String, String>? {
    // Wi-Fi before Ethernet, so the answer does not depend on the order the networks came in.
    val ordered = networks.values.sortedBy { if (it.transport == "wifi") 0 else 1 }
    for (seen in ordered) {
      val (ip, prefix) = privateAddressOf(seen.link) ?: continue
      return mapOf("type" to seen.transport, "ipAddress" to ip.hostAddress.orEmpty(), "subnet" to maskOf(prefix))
    }
    return null
  }

  /** Tells JavaScript the network when it changed; called with `lock` held. */
  private fun publishLocked() {
    val now = snapshot()
    if (now == lastSent) return
    lastSent = now
    try {
      sendEvent("onChange", mapOf("network" to now))
    } catch (ignored: RuntimeException) {
      // No JavaScript listening yet: `current()` answers when it asks.
    }
  }

  /** The Wi-Fi or Ethernet network whose own subnet holds `host`, or null. */
  private fun networkFor(host: ByteArray): Network? {
    for ((network, seen) in networks) {
      val (ip, prefix) = privateAddressOf(seen.link) ?: continue
      if (sameSubnet(ip.address, host, prefix)) return network
    }
    return null
  }

  private fun clientFor(network: Network): OkHttpClient =
    clients.getOrPut(network) {
      base.newBuilder()
        .socketFactory(network.socketFactory)
        // The host is an address already; nothing is looked up, and never on another network.
        .dns(object : Dns {
          override fun lookup(hostname: String): List<InetAddress> = network.getAllByName(hostname).toList()
        })
        .build()
    }

  // ---------------------------------------------------------------------------------------------------------------
  // The request
  // ---------------------------------------------------------------------------------------------------------------

  private fun send(id: String, url: String, method: String, headers: Map<String, String>, body: ByteArray?, promise: Promise) {
    val call = try {
      prepare(url, method, headers, body)
    } catch (refused: Refused) {
      synchronized(lock) { waiting.remove(id) }
      promise.reject(refused.code, refused.message, null)
      return
    }
    synchronized(lock) {
      // Not announced, stopped by JavaScript meanwhile, or the module is gone: it is never sent.
      if (waiting.remove(id) != false || !running) {
        promise.reject("ERR_ABORTED", "Aborted", null)
        return
      }
      calls[id] = call
    }
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) {
        synchronized(lock) { calls.remove(id) }
        promise.reject(if (call.isCanceled()) "ERR_ABORTED" else "ERR_NETWORK", "Network request failed", null)
      }

      override fun onResponse(call: Call, response: Response) {
        try {
          response.use {
            val bytes = boundedBody(it)
            if (bytes == null) {
              synchronized(lock) { calls.remove(id) }
              promise.reject("ERR_TOO_LARGE", "Network request failed", null)
              return
            }
            val pairs = JSONArray()
            for (i in 0 until it.headers.size) pairs.put(JSONArray().put(it.headers.name(i)).put(it.headers.value(i)))
            synchronized(lock) { calls.remove(id) }
            promise.resolve(mapOf("status" to it.code, "headers" to pairs.toString().toByteArray(Charsets.UTF_8), "body" to bytes))
          }
        } catch (e: IOException) {
          synchronized(lock) { calls.remove(id) }
          promise.reject(if (call.isCanceled()) "ERR_ABORTED" else "ERR_NETWORK", "Network request failed", null)
        }
      }
    })
  }

  private class Refused(val code: String, override val message: String) : Exception(message)

  /** The OkHttp call for a request the module may send, or `Refused`. */
  private fun prepare(url: String, method: String, headers: Map<String, String>, body: ByteArray?): Call {
    val target = url.toHttpUrlOrNull()
    val host = target?.let { literalIPv4(it.host) }
    if (target == null || target.scheme != "http" || host == null || !isPrivate(host) || target.port !in 1024..65535)
      throw Refused("ERR_NOT_LOCAL", "Only a private address is sent over the Wi-Fi network")
    // Found and given its client in one step, so `forget()` or `stop()` cannot leave a client for a removed network.
    val client = synchronized(lock) { networkFor(host)?.let { clientFor(it) } }
      ?: throw Refused("ERR_NO_WIFI", "No Wi-Fi network holds this address")
    val verb = method.uppercase()
    val request = try {
      val builder = Headers.Builder()
      for ((name, value) in headers) builder.add(name, value)
      // The content type is the one in `headers` (OkHttp keeps it when the body names none), as a fetch sends it.
      val payload = when {
        verb == "POST" || verb == "PUT" || verb == "PATCH" -> (body ?: ByteArray(0)).toRequestBody(null)
        body == null || body.isEmpty() -> null
        verb == "GET" || verb == "HEAD" -> throw IllegalArgumentException("A $verb request has no body")
        else -> body.toRequestBody(null)
      }
      Request.Builder().url(target).headers(builder.build()).method(verb, payload).build()
    } catch (error: IllegalArgumentException) {
      throw Refused("ERR_REQUEST", error.message ?: "Bad request")
    }
    return client.newCall(request)
  }

  /**
   * The whole body, or null when it is larger than `MAX_BODY_BYTES`. A declared length over the limit is refused before
   * anything is read; otherwise at most one byte more than the limit is ever held, whatever the server sends.
   */
  private fun boundedBody(response: Response): ByteArray? {
    val body = response.body ?: return ByteArray(0)
    if (body.contentLength() > MAX_BODY_BYTES) return null
    val source = body.source()
    if (source.request(MAX_BODY_BYTES + 1)) return null
    return source.readByteArray()
  }

  companion object {
    /**
     * The largest answer read into memory: the app's own limit for a document or photo fetched on the warehouse network
     * (MAX_SHARED_DOCUMENT_BYTES in src/utils/shareDocument.ts, MAX_PHOTO_BYTES in src/config/lanPhotos.ts).
     */
    const val MAX_BODY_BYTES: Long = 25L * 1024 * 1024

    private val DOTTED = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")

    /** The four bytes of a dotted IPv4 literal written the usual way (no leading zeros), or null. Never a name lookup. */
    fun literalIPv4(host: String): ByteArray? {
      val match = DOTTED.matchEntire(host) ?: return null
      val parts = match.groupValues.drop(1)
      if (parts.any { it.length > 1 && it.startsWith('0') }) return null
      val numbers = parts.map { it.toInt() }
      if (numbers.any { it > 255 }) return null
      return ByteArray(4) { numbers[it].toByte() }
    }

    /** RFC 1918: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16. */
    fun isPrivate(address: ByteArray): Boolean {
      if (address.size != 4) return false
      val first = address[0].toInt() and 0xff
      val second = address[1].toInt() and 0xff
      return first == 10 || (first == 172 && second in 16..31) || (first == 192 && second == 168)
    }

    fun sameSubnet(a: ByteArray, b: ByteArray, prefix: Int): Boolean {
      if (a.size != 4 || b.size != 4) return false
      val mask = if (prefix == 0) 0 else (-1 shl (32 - prefix))
      return (toInt(a) and mask) == (toInt(b) and mask)
    }

    fun maskOf(prefix: Int): String {
      val mask = if (prefix == 0) 0 else (-1 shl (32 - prefix))
      return InetAddress.getByAddress(
        byteArrayOf((mask ushr 24).toByte(), (mask ushr 16).toByte(), (mask ushr 8).toByte(), mask.toByte())
      ).hostAddress.orEmpty()
    }

    private fun toInt(address: ByteArray): Int =
      ((address[0].toInt() and 0xff) shl 24) or ((address[1].toInt() and 0xff) shl 16) or
        ((address[2].toInt() and 0xff) shl 8) or (address[3].toInt() and 0xff)
  }
}
