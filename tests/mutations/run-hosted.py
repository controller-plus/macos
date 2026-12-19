"""Compile branch session code with in-memory stores. No keychain, device, or network.

Only platform stores, Android dispatch/URI APIs, iOS URLSession and WebRTC are
stand-ins. DirectUpgrade, InputPacer, and session lifecycle methods are unchanged.
"""
from pathlib import Path
import os
import subprocess
import sys
import re
import shutil
import tempfile
ROOT = Path(os.environ['HOSTED_WORK'] if 'HOSTED_WORK' in os.environ else tempfile.mkdtemp(prefix='controller-upgrade-hosted-')).resolve()
BUILD = ROOT
EVIDENCE = Path(os.environ.get('HOSTED_EVIDENCE', str(ROOT / 'evidence'))).resolve()
for directory in [ROOT, EVIDENCE, ROOT / 'system-tmp']:
    directory.mkdir(parents=True, exist_ok=True)
SOURCE = Path(os.environ['SOURCE_ROOT']).resolve()
PHASE = os.environ.get('PHASE', 'current')
TEST_SOURCE = SOURCE
ENV = {**os.environ, 'TMPDIR': str(ROOT / 'system-tmp')}
for key in ['BASELINE', 'COMPAT', 'EXTRA', 'FIFTH', 'ONLY_EIGHTH']:
    os.environ.pop(key, None)
for key in ['PERMANENT', 'NEW', 'SIXTH', 'SEVENTH', 'LIFECYCLE', 'EIGHTH', 'MODEL', 'MODEL_ONLY']:
    os.environ[key] = '1'

def block(text, marker):
    start = text.index(marker)
    pos = text.index('{', start) + 1
    depth = 1
    while depth:
        depth += (text[pos] == '{') - (text[pos] == '}')
        pos += 1
    return text[start:pos]

def run(args, log, **kwargs):
    if 'org.junit.runner.JUnitCore' in args:
        args = args[:args.index('org.junit.runner.JUnitCore') + 1] + ['controller.plus.UpgradeModelTest']
    with (EVIDENCE / log).open('w') as out:
        result = subprocess.run(args, stdout=out, stderr=subprocess.STDOUT, env=ENV, **kwargs)
    print(log, 'exit', result.returncode, flush=True)
    if result.returncode:
        print((EVIDENCE / log).read_text()[-7000:])
        raise SystemExit(result.returncode)

def swift():
    work = BUILD / 'swift-current'
    work.mkdir(exist_ok=True)
    src = SOURCE / 'ios/Sources'
    session = (src / 'Session.swift').read_text()
    session = session.replace('private func startPeer(', 'func startPeer(')
    session = session.replace('private func answerChallenge(', 'func answerChallenge(').replace('private func remember(', 'func remember(')
    original_seat = block(session, 'enum SeatStore {')
    session = session.replace(original_seat, 'enum SeatStore {\n      static var values: [String:String] = [:]\n      static func read(_ key: String) -> String? { values[key] }\n      static func write(_ key: String, _ value: String?) { values[key] = value }\n    }')
    code = session + '\n' + (src / 'DirectUpgrade.swift').read_text() + '\n' + (src / 'Wire.swift').read_text()
    code += '\n' + block((src / 'Computers.swift').read_text(), 'struct RememberedComputer:')
    code += '\n' + block((src / 'GamepadDisplay.swift').read_text(), 'struct ControllerLinkStatus:')
    code += '\nenum SurfaceModel {\n' + block((src / 'Surfaces/SurfaceModel.swift').read_text(), 'static func integer(') + '\n}\n'
    code += '\n' + block((src / 'ControllerSetting.swift').read_text(), '@MainActor final class ControllerSettingsChannel')
    code += '\n    enum ComputerStore {\n      static var list: [RememberedComputer] = [], keys: [String:String] = [:]\n      static func all() -> [RememberedComputer] { list }\n      static func secret(for id: String) -> String? { keys[id] }\n      static var deviceID: String { "review-phone" }\n      static func save(_ c: RememberedComputer, secret: String?) {\n        list.removeAll { $0.id == c.id }; list.append(c)\n        if let secret { keys[c.id] = secret }\n      }\n      static func touch(_ id: String, relay: (origin: String, id: String)? = nil) {}\n      static func remove(_ id: String) { list.removeAll { $0.id == id }; keys[id] = nil }\n    }\n    final class URLSession {\n      static var delegates: [PinnedConnection] = []\n      init(configuration: URLSessionConfiguration, delegate: PinnedConnection?, delegateQueue: OperationQueue?) {\n        if let delegate { Self.delegates.append(delegate) }\n      }\n      func webSocketTask(with request: URLRequest) -> HostedSessionSocket { HostedSessionSocket() }\n      func invalidateAndCancel() {}\n    }\n    final class HostedSessionSocket: SessionCandidate {\n      var maximumMessageSize = 0\n      var closeCode = URLSessionWebSocketTask.CloseCode.normalClosure\n      func resume() {}\n      func send(_ message: URLSessionWebSocketTask.Message, completionHandler: @escaping @Sendable (Error?) -> Void) { completionHandler(nil) }\n      func cancel(with code: URLSessionWebSocketTask.CloseCode, reason: Data?) { closeCode = code }\n      func receive() async throws -> URLSessionWebSocketTask.Message { throw NSError(domain:"test", code:1) }\n    }\n    @MainActor final class PeerLink {\n      enum State { case connecting, open, interrupted, failed, closed }\n      static var initialState = State.failed\n      var state = PeerLink.initialState, route: String?, id = "review", isOpen = false\n      var onSignal: (([String:Any])->Void)?, onInput: ((Data)->Void)?\n      var onControl: (([String:Any])->Void)?, onState: ((State)->Void)?\n      init(iceServers: [[String:Any]]) {}\n      func start() {}\n      func receive(_ data: [String:Any]) {}\n      var sentInput: [Data] = [], sentReliable: [Data] = []\n      func sendInput(_ data: Data) -> Bool { if !isOpen { return false }; sentInput.append(data); return true }\n      func sendReliable(_ data: Data) -> Bool { if !isOpen { return false }; sentReliable.append(data); return true }\n      func close(notify: Bool) {}\n    }\n    '
    pinned = (src / 'PinnedConnection.swift').read_text().replace('URLSession', 'Foundation.URLSession')
    code += '\n' + pinned
    if (src / 'PeerSignal.swift').exists():
        code += '\n' + (src / 'PeerSignal.swift').read_text()
    code += (TEST_SOURCE / 'ios/tests/PinFixtures.swift').read_text()
    code += (TEST_SOURCE / 'ios/tests/KeyPinTests.swift').read_text().replace('@testable import ControllerPlus', '').replace('let session = URLSession(', 'let session = Foundation.URLSession(')
    code += (TEST_SOURCE / 'ios/tests/DirectUpgradeTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/HandoffRouteTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/ReviewFourthTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/InputStreamTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/ReviewSixthTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/ReviewSeventhTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/ConnectionLifecycleTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/ReviewEighthTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += (TEST_SOURCE / 'ios/tests/UpgradeModelTests.swift').read_text().replace('@testable import ControllerPlus', '')
    code += '\n    @main struct ReviewRunner {\n      @MainActor static func main() {\n        let suite = XCTestSuite(name:"Direct upgrade fixes")\n        suite.addTest(DirectUpgradeTests.defaultTestSuite)\n        suite.addTest(SessionHandoffTests.defaultTestSuite)\n        suite.addTest(KeyPinTests.defaultTestSuite)\n        suite.addTest(' + 'HandoffRouteTests' + '.defaultTestSuite)\n        ' + '' + '\n        ' + 'suite.addTest(ReviewFourthTests.defaultTestSuite)' + '\n        ' + '' + '\n        suite.addTest(InputStreamTests.defaultTestSuite)\n        ' + 'suite.addTest(ReviewSixthTests.defaultTestSuite)' + '\n        ' + 'suite.addTest(ReviewSeventhTests.defaultTestSuite)' + '\n        ' + 'suite.addTest(ConnectionLifecycleTests.defaultTestSuite)' + '\n        ' + 'suite.addTest(ReviewEighthTests.defaultTestSuite)' + '\n        ' + 'suite.addTest(UpgradeModelTests.defaultTestSuite)' + '\n        suite.run()\n        exit(suite.testRun?.hasSucceeded == true ? 0 : 1)\n      }\n    }\n    '
    code = re.sub('^.*suite\\.addTest\\((?!UpgradeModelTests)[^\\n]*\\n', '', code, flags=re.M)
    file = work / 'Review.swift'
    file.write_text(code)
    developer = subprocess.check_output(['xcode-select', '-p'], text=True).strip()
    framework = developer + '/Platforms/MacOSX.platform/Developer/Library/Frameworks'
    lib = developer + '/Platforms/MacOSX.platform/Developer/usr/lib'
    run(['xcrun', 'swiftc', '-parse-as-library', '-swift-version', '5', '-I', lib, '-L', lib, '-lXCTestSwiftSupport', '-Xlinker', '-rpath', '-Xlinker', lib, '-F', framework, '-Xlinker', '-rpath', '-Xlinker', framework, '-module-cache-path', str(work / 'module-cache'), str(file), '-o', str(work / 'review-tests')], 'ios-repro-' + PHASE + '-compile.log')
    run([str(work / 'review-tests')], 'ios-repro-' + PHASE + '.log')

def kotlin():
    work = BUILD / 'kotlin-current'
    work.mkdir(exist_ok=True)
    for generated in work.glob('*.kt'):
        generated.unlink()
    shutil.rmtree(work / 'classes', ignore_errors=True)
    src = SOURCE / 'android/app/src/main/java/controller/plus'
    session = (src / 'ControllerSession.kt').read_text()
    for imp in ['android.security.keystore.KeyGenParameterSpec', 'android.security.keystore.KeyProperties', 'android.util.Base64']:
        session = session.replace('import ' + imp + '\n', '')
    session = session.replace(block(session, 'open class SeatStore(') if 'open class SeatStore(' in session else block(session, 'class SeatStore('), 'open class SeatStore(context: Context, file: String = "seats") {\n      private val values = mutableMapOf<String,String>()\n      open fun read(key:String):String? = values[key]\n      open fun write(key:String,value:String?) { if(value==null)values.remove(key) else values[key]=value }\n    }')
    session = session.replace(block(session, 'class ComputerStore('), 'class ComputerStore(context: Context, secrets:SeatStore = SeatStore(context), seats:SeatStore = SeatStore(context)) {\n      private val list=mutableListOf<RememberedComputer>(); private val keys=mutableMapOf<String,String>()\n      fun all()=list.toList()\n      fun save(c:RememberedComputer,secret:String?) {list.removeAll{it.id==c.id};list.add(c);if(secret!=null)keys[c.id]=secret}\n      fun touch(id:String,relayOrigin:String?=null,relayId:String?=null) {}\n      fun remove(id:String) {list.removeAll{it.id==id};keys.remove(id)}\n      fun secret(id:String)=keys[id]\n      val deviceId="review-phone"\n    }')
    session = session.replace('OkHttpClient.Builder()', 'OkHttpClient.Builder().dns(object : okhttp3.Dns {\n      override fun lookup(host: String): List<java.net.InetAddress> {\n        require(host == "127.0.0.1" || host == "localhost" || host == "::1") { "Non-loopback lookup blocked: " + host }\n        return listOf(java.net.InetAddress.getByAddress(byteArrayOf(127,0,0,1)))\n      }\n    })')
    session = session.replace('transport.newWebSocket(request, listener)', 'HostedAndroidSocket(request)')
    (work / 'ControllerSession.kt').write_text(session)
    (work / 'Context.kt').write_text('package android.content\n    open class Context {open fun getSharedPreferences(name:String,mode:Int):SharedPreferences=throw Error("unused")}\n    open class ContextWrapper(base:Context?):Context()\n    interface SharedPreferences { fun getString(key:String, fallback:String?):String?;fun edit():Editor\n      interface Editor { fun putString(key:String,value:String?):Editor;fun remove(key:String):Editor;fun commit():Boolean;fun apply() }\n    }\n    ')
    (work / 'Os.kt').write_text('package android.os\n    class Looper { companion object { private val main=Looper();fun getMainLooper()=main;fun myLooper()=main } }\n    class Handler(looper:Looper) {\n      val queued=mutableListOf<Runnable>()\n      fun post(work:Runnable):Boolean {queued.add(work);return true}\n      fun postDelayed(work:Runnable,delay:Long):Boolean {queued.add(work);return true}\n      fun removeCallbacks(work:Runnable) {queued.removeAll{it===work}}\n    }\n    object SystemClock { fun elapsedRealtime()=12345L;fun uptimeMillis()=12345L }\n    ')
    (work / 'Log.kt').write_text('package android.util\nobject Log {fun d(tag:String,text:String)=0}\n')
    (work / 'Uri.kt').write_text('package android.net\n    class Uri(private val text:String) {\n      private val u=java.net.URI(text)\n      val scheme get()=u.scheme;val host get()=u.host;val userInfo get()=u.userInfo\n      val fragment get()=u.fragment;val port get()=u.port;val path get()=u.path\n      fun getQueryParameters(name:String):List<String> = (u.rawQuery?:"").split(\'&\').mapNotNull { val p=it.split(\'=\',limit=2);if(p[0]==name)p.getOrElse(1){""}else null }\n      fun getQueryParameter(name:String)=getQueryParameters(name).firstOrNull()\n      fun buildUpon()=Builder(u)\n      override fun toString()=text\n      class Builder(private val u:java.net.URI) { private var p=u.path;private var q=u.query;private var f=u.fragment\n        fun path(value:String)=apply{p=value};fun query(value:String?)=apply{q=value};fun fragment(value:String?)=apply{f=value}\n        fun build()=Uri(java.net.URI(u.scheme,u.userInfo,u.host,u.port,p,q,f).toString()) }\n      companion object {fun parse(text:String)=Uri(text)}\n    }\n    ')
    (work / 'AppStubs.kt').write_text('package controller.plus\n    import org.json.JSONObject\n    import org.json.JSONArray\n    object BuildConfig {const val DEBUG=false;const val TRUSTED_RELAY_ORIGINS=""}\n    object AppVersion {val name="test";fun hello()=JSONObject();fun valid(s:String)=true}\n    object UpdatePrompt {fun message(a:String?,b:String?,c:String)="update"}\n    object Plain {fun text(a:String?,fallback:String,max:Int)=a?:fallback}\n    class PeerLink(ice:JSONArray) : SessionPeer {\n      enum class State {OPEN,INTERRUPTED,CONNECTING,FAILED,CLOSED}\n      companion object { var initialState = State.FAILED };var state=initialState;override val id="review";override var route:String?=null;override var isOpen=false\n      var onSignal:(JSONObject)->Unit={};var onInput:(ByteArray)->Unit={}\n      var onControl:(JSONObject)->Unit={};var onState:(State)->Unit={}\n      fun start(){};override fun receive(data:JSONObject){};override fun close(notify:Boolean){}\n      val sentInput=mutableListOf<ByteArray>();val sentReliable=mutableListOf<ByteArray>()\n      override fun sendInput(bytes:ByteArray):Boolean {if(!isOpen)return false;sentInput.add(bytes);return true}\n      override fun sendReliable(bytes:ByteArray):Boolean {if(!isOpen)return false;sentReliable.add(bytes);return true}\n    }\n    ')
    with (work / 'AppStubs.kt').open('a') as stub:
        stub.write('\n    class HostedAndroidSocket(private val req:okhttp3.Request):okhttp3.WebSocket {\n      override fun request()=req\n      override fun queueSize()=0L\n      override fun send(text:String)=true\n      override fun send(bytes:okio.ByteString)=true\n      override fun close(code:Int,reason:String?)=true\n      override fun cancel(){}\n    }\n')
    if 'interface SessionPeer' not in session:
        stub = work / 'AppStubs.kt'
        stub.write_text(stub.read_text().replace(' : SessionPeer', '').replace('override ', ''))
    cache = Path(os.environ.get('GRADLE_USER_HOME', str(Path.home() / '.gradle')))

    def jar(name):
        matches = list(cache.rglob(name))
        assert matches, name
        return str(matches[0])
    compiler_names = ['kotlin-compiler-embeddable-2.2.10.jar', 'kotlin-stdlib-2.2.10.jar', 'kotlin-script-runtime-2.2.10.jar', 'kotlin-reflect-1.6.10.jar', 'kotlin-daemon-embeddable-2.2.10.jar', 'kotlinx-coroutines-core-jvm-1.8.0.jar', 'annotations-13.0.jar']
    libs = [jar(name) for name in ['kotlin-stdlib-2.2.10.jar', 'json-20240303.jar', 'junit-4.13.2.jar', 'hamcrest-core-1.3.jar', 'okhttp-4.12.0.jar', 'okio-jvm-3.6.0.jar', 'annotations-13.0.jar']]
    java = str(Path(os.environ['JAVA_HOME']) / 'bin/java') if os.environ.get('JAVA_HOME') else shutil.which('java')
    if not java:
        raise ValueError('Java 17 or newer is required; set JAVA_HOME')
    sources = [str(f) for f in work.glob('*.kt')] + [str(src / name) for name in ['DirectUpgrade.kt', 'Wire.kt', 'Remote.kt', 'PinnedConnection.kt', 'ConnectionIndicator.kt']]
    if (src / 'PeerSignal.kt').exists():
        sources.append(str(src / 'PeerSignal.kt'))
    sources += [str(TEST_SOURCE / 'android/app/src/test/java/controller/plus' / name) for name in ['DirectUpgradeTest.kt', 'SessionHandoffTest.kt', 'KeyPinTest.kt', 'PinFixtures.kt', 'SessionTestContext.kt']]
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/HandoffRouteTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/ReviewFourthTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/InputStreamTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/ReviewSixthTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/ReviewSeventhTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/ReviewEighthTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/UpgradeModelTest.kt'))
    sources.append(str(TEST_SOURCE / 'android/app/src/test/java/controller/plus/ConnectionLifecycleTest.kt'))
    hosted_sources = []
    for i, name in enumerate(sources):
        p = Path(name)
        if '/src/test/' in name:
            dest = work / ('Fixture' + str(i) + '-' + p.name)
            dest.write_text(p.read_text())
            hosted_sources.append(str(dest))
        else:
            hosted_sources.append(name)
    sources = hosted_sources
    run([java, '-Xmx512m', '-cp', ':'.join((jar(name) for name in compiler_names)), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect', '-jvm-target', '17', '-classpath', ':'.join(libs), '-d', str(work / 'classes')] + sources, 'android-repro-' + PHASE + '-compile.log')
    run([java, '-Xmx256m', '-cp', ':'.join([str(work / 'classes')] + libs), 'org.junit.runner.JUnitCore', 'controller.plus.DirectUpgradeTest', 'controller.plus.SessionHandoffTest', 'controller.plus.KeyPinTest', 'controller.plus.HandoffRouteTest'] + (['controller.plus.ReviewFourthTest'] if os.environ.get('EXTRA') or os.environ.get('NEW') else []) + [] + ['controller.plus.InputStreamTest'] + ['controller.plus.ReviewSixthTest'] + ['controller.plus.ReviewSeventhTest'] + ['controller.plus.ConnectionLifecycleTest'] + ['controller.plus.ReviewEighthTest'] + ['controller.plus.UpgradeModelTest'], 'android-repro-' + PHASE + '.log')
if __name__ == '__main__':
    {'swift': swift, 'kotlin': kotlin}[sys.argv[1]]()
