export namespace main {
	
	export class AdbBattery {
	    level: number;
	    status: string;
	    health: string;
	    temperature: number;
	    voltage: number;
	
	    static createFrom(source: any = {}) {
	        return new AdbBattery(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.level = source["level"];
	        this.status = source["status"];
	        this.health = source["health"];
	        this.temperature = source["temperature"];
	        this.voltage = source["voltage"];
	    }
	}
	export class AdbDevice {
	    serial: string;
	    state: string;
	    model: string;
	    manufacturer: string;
	    brand: string;
	    product: string;
	    device: string;
	    android: string;
	    sdk: string;
	    transportId: string;
	    connection: string;
	    displayName: string;
	    isEmulator: boolean;
	    authorized: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AdbDevice(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.serial = source["serial"];
	        this.state = source["state"];
	        this.model = source["model"];
	        this.manufacturer = source["manufacturer"];
	        this.brand = source["brand"];
	        this.product = source["product"];
	        this.device = source["device"];
	        this.android = source["android"];
	        this.sdk = source["sdk"];
	        this.transportId = source["transportId"];
	        this.connection = source["connection"];
	        this.displayName = source["displayName"];
	        this.isEmulator = source["isEmulator"];
	        this.authorized = source["authorized"];
	    }
	}
	export class AdbStorage {
	    mount: string;
	    totalKb: number;
	    usedKb: number;
	    availableKb: number;
	    usePercent: number;
	
	    static createFrom(source: any = {}) {
	        return new AdbStorage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mount = source["mount"];
	        this.totalKb = source["totalKb"];
	        this.usedKb = source["usedKb"];
	        this.availableKb = source["availableKb"];
	        this.usePercent = source["usePercent"];
	    }
	}
	export class AdbDeviceDetails {
	    serial: string;
	    model: string;
	    manufacturer: string;
	    brand: string;
	    android: string;
	    sdk: string;
	    cpu: string;
	    abi: string;
	    cpuCores: number;
	    resolution: string;
	    density: string;
	    battery: AdbBattery;
	    storage: AdbStorage[];
	    memoryTotalKb: number;
	    memoryAvailableKb: number;
	    properties: Record<string, string>;
	
	    static createFrom(source: any = {}) {
	        return new AdbDeviceDetails(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.serial = source["serial"];
	        this.model = source["model"];
	        this.manufacturer = source["manufacturer"];
	        this.brand = source["brand"];
	        this.android = source["android"];
	        this.sdk = source["sdk"];
	        this.cpu = source["cpu"];
	        this.abi = source["abi"];
	        this.cpuCores = source["cpuCores"];
	        this.resolution = source["resolution"];
	        this.density = source["density"];
	        this.battery = this.convertValues(source["battery"], AdbBattery);
	        this.storage = this.convertValues(source["storage"], AdbStorage);
	        this.memoryTotalKb = source["memoryTotalKb"];
	        this.memoryAvailableKb = source["memoryAvailableKb"];
	        this.properties = source["properties"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AdbResult {
	    output: string;
	    exitCode: number;
	    ok: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AdbResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.ok = source["ok"];
	    }
	}
	
	export class AndroidBuildRequest {
	    root: string;
	    variant: string;
	    module: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidBuildRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.variant = source["variant"];
	        this.module = source["module"];
	    }
	}
	export class AndroidBuildResult {
	    ok: boolean;
	    command: string;
	    output: string;
	    exitCode: number;
	    apks: string[];
	    durationMs: number;
	    runId: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidBuildResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.apks = source["apks"];
	        this.durationMs = source["durationMs"];
	        this.runId = source["runId"];
	    }
	}
	export class AndroidConfig {
	    sdkPath: string;
	    scrcpyPath: string;
	    gradlePath: string;
	    javaHome: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sdkPath = source["sdkPath"];
	        this.scrcpyPath = source["scrcpyPath"];
	        this.gradlePath = source["gradlePath"];
	        this.javaHome = source["javaHome"];
	    }
	}
	export class AndroidToolInfo {
	    id: string;
	    name: string;
	    path: string;
	    version: string;
	    available: boolean;
	    required: boolean;
	    hint: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidToolInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.available = source["available"];
	        this.required = source["required"];
	        this.hint = source["hint"];
	    }
	}
	export class AndroidPlatform {
	    api: number;
	    dir: string;
	    version: string;
	    codename: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidPlatform(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.api = source["api"];
	        this.dir = source["dir"];
	        this.version = source["version"];
	        this.codename = source["codename"];
	    }
	}
	export class AndroidEnvironment {
	    platform: string;
	    sdkPath: string;
	    sdkSource: string;
	    adbPath: string;
	    adbVersion: string;
	    fastbootPath: string;
	    fastbootVersion: string;
	    emulatorPath: string;
	    emulatorVersion: string;
	    gradlePath: string;
	    gradleVersion: string;
	    javaPath: string;
	    javaVersion: string;
	    kotlinPath: string;
	    kotlinVersion: string;
	    scrcpyPath: string;
	    scrcpyVersion: string;
	    platforms: AndroidPlatform[];
	    buildTools: string[];
	    cmdlineTools: string[];
	    systemImages: string[];
	    avds: string[];
	    tools: AndroidToolInfo[];
	    missing: string[];
	    guidance: string[];
	
	    static createFrom(source: any = {}) {
	        return new AndroidEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.platform = source["platform"];
	        this.sdkPath = source["sdkPath"];
	        this.sdkSource = source["sdkSource"];
	        this.adbPath = source["adbPath"];
	        this.adbVersion = source["adbVersion"];
	        this.fastbootPath = source["fastbootPath"];
	        this.fastbootVersion = source["fastbootVersion"];
	        this.emulatorPath = source["emulatorPath"];
	        this.emulatorVersion = source["emulatorVersion"];
	        this.gradlePath = source["gradlePath"];
	        this.gradleVersion = source["gradleVersion"];
	        this.javaPath = source["javaPath"];
	        this.javaVersion = source["javaVersion"];
	        this.kotlinPath = source["kotlinPath"];
	        this.kotlinVersion = source["kotlinVersion"];
	        this.scrcpyPath = source["scrcpyPath"];
	        this.scrcpyVersion = source["scrcpyVersion"];
	        this.platforms = this.convertValues(source["platforms"], AndroidPlatform);
	        this.buildTools = source["buildTools"];
	        this.cmdlineTools = source["cmdlineTools"];
	        this.systemImages = source["systemImages"];
	        this.avds = source["avds"];
	        this.tools = this.convertValues(source["tools"], AndroidToolInfo);
	        this.missing = source["missing"];
	        this.guidance = source["guidance"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AndroidModule {
	    path: string;
	    name: string;
	    buildFile: string;
	    applicationId: string;
	    namespace: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidModule(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.name = source["name"];
	        this.buildFile = source["buildFile"];
	        this.applicationId = source["applicationId"];
	        this.namespace = source["namespace"];
	    }
	}
	
	export class AndroidProjectInfo {
	    root: string;
	    isAndroidProject: boolean;
	    gradleWrapper: string;
	    gradleCommand: string;
	    gradleAvailable: boolean;
	    modules: AndroidModule[];
	    manifest: string;
	    applicationId: string;
	    variants: string[];
	    apks: string[];
	    notes: string[];
	
	    static createFrom(source: any = {}) {
	        return new AndroidProjectInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.isAndroidProject = source["isAndroidProject"];
	        this.gradleWrapper = source["gradleWrapper"];
	        this.gradleCommand = source["gradleCommand"];
	        this.gradleAvailable = source["gradleAvailable"];
	        this.modules = this.convertValues(source["modules"], AndroidModule);
	        this.manifest = source["manifest"];
	        this.applicationId = source["applicationId"];
	        this.variants = source["variants"];
	        this.apks = source["apks"];
	        this.notes = source["notes"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AndroidRunStep {
	    name: string;
	    ok: boolean;
	    output: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidRunStep(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.ok = source["ok"];
	        this.output = source["output"];
	    }
	}
	export class AndroidRunResult {
	    ok: boolean;
	    steps: AndroidRunStep[];
	    apk: string;
	    package: string;
	    serial: string;
	
	    static createFrom(source: any = {}) {
	        return new AndroidRunResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.steps = this.convertValues(source["steps"], AndroidRunStep);
	        this.apk = source["apk"];
	        this.package = source["package"];
	        this.serial = source["serial"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class GradleError {
	    kind: string;
	    message: string;
	    hint?: string;
	
	    static createFrom(source: any = {}) {
	        return new GradleError(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.message = source["message"];
	        this.hint = source["hint"];
	    }
	}
	export class GradleModule {
	    path: string;
	    name: string;
	    dir: string;
	
	    static createFrom(source: any = {}) {
	        return new GradleModule(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.name = source["name"];
	        this.dir = source["dir"];
	    }
	}
	export class GradleStatus {
	    projectRoot: string;
	    available: boolean;
	    command: string;
	    source: string;
	    version?: string;
	    wrapper?: string;
	    javaHome?: string;
	    offline: boolean;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GradleStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.projectRoot = source["projectRoot"];
	        this.available = source["available"];
	        this.command = source["command"];
	        this.source = source["source"];
	        this.version = source["version"];
	        this.wrapper = source["wrapper"];
	        this.javaHome = source["javaHome"];
	        this.offline = source["offline"];
	        this.error = source["error"];
	    }
	}
	export class GradleProjectInfo {
	    root: string;
	    isGradle: boolean;
	    status: GradleStatus;
	    modules: GradleModule[];
	    buildFile?: string;
	    settingsFile?: string;
	
	    static createFrom(source: any = {}) {
	        return new GradleProjectInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.isGradle = source["isGradle"];
	        this.status = this.convertValues(source["status"], GradleStatus);
	        this.modules = this.convertValues(source["modules"], GradleModule);
	        this.buildFile = source["buildFile"];
	        this.settingsFile = source["settingsFile"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GradleResult {
	    ok: boolean;
	    runId: string;
	    command: string;
	    output: string;
	    exitCode: number;
	    durationMs: number;
	    errors: GradleError[];
	    timedOut: boolean;
	    cancelled: boolean;
	
	    static createFrom(source: any = {}) {
	        return new GradleResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.runId = source["runId"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.durationMs = source["durationMs"];
	        this.errors = this.convertValues(source["errors"], GradleError);
	        this.timedOut = source["timedOut"];
	        this.cancelled = source["cancelled"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class JDKInfo {
	    home: string;
	    javaExe: string;
	    version: string;
	    major: number;
	    vendor: string;
	    source: string;
	
	    static createFrom(source: any = {}) {
	        return new JDKInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.home = source["home"];
	        this.javaExe = source["javaExe"];
	        this.version = source["version"];
	        this.major = source["major"];
	        this.vendor = source["vendor"];
	        this.source = source["source"];
	    }
	}
	export class JVMConfig {
	    jdkPath: string;
	    gradlePath: string;
	    kotlinLspPath: string;
	    gradleUserHome: string;
	    offline: boolean;
	    kpmPath: string;
	    kpmOffline: boolean;
	
	    static createFrom(source: any = {}) {
	        return new JVMConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jdkPath = source["jdkPath"];
	        this.gradlePath = source["gradlePath"];
	        this.kotlinLspPath = source["kotlinLspPath"];
	        this.gradleUserHome = source["gradleUserHome"];
	        this.offline = source["offline"];
	        this.kpmPath = source["kpmPath"];
	        this.kpmOffline = source["kpmOffline"];
	    }
	}
	export class JavaEnvironment {
	    jdks: JDKInfo[];
	    selectedJdk?: JDKInfo;
	    jdkError?: string;
	    jdtlsAvailable: boolean;
	    jdtlsError?: string;
	    kotlinAvailable: boolean;
	    kotlinError?: string;
	    gradle: GradleStatus;
	    config: JVMConfig;
	
	    static createFrom(source: any = {}) {
	        return new JavaEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jdks = this.convertValues(source["jdks"], JDKInfo);
	        this.selectedJdk = this.convertValues(source["selectedJdk"], JDKInfo);
	        this.jdkError = source["jdkError"];
	        this.jdtlsAvailable = source["jdtlsAvailable"];
	        this.jdtlsError = source["jdtlsError"];
	        this.kotlinAvailable = source["kotlinAvailable"];
	        this.kotlinError = source["kotlinError"];
	        this.gradle = this.convertValues(source["gradle"], GradleStatus);
	        this.config = this.convertValues(source["config"], JVMConfig);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class KPMInitRequest {
	    root: string;
	    name: string;
	    group: string;
	    version: string;
	
	    static createFrom(source: any = {}) {
	        return new KPMInitRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.name = source["name"];
	        this.group = source["group"];
	        this.version = source["version"];
	    }
	}
	export class KPMManifest {
	    name: string;
	    group: string;
	    version: string;
	    sourceDir: string;
	    buildDir: string;
	    testDir: string;
	    dependencies: Record<string, any>;
	    devDependencies: Record<string, any>;
	    raw: Record<string, any>;
	
	    static createFrom(source: any = {}) {
	        return new KPMManifest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.group = source["group"];
	        this.version = source["version"];
	        this.sourceDir = source["sourceDir"];
	        this.buildDir = source["buildDir"];
	        this.testDir = source["testDir"];
	        this.dependencies = source["dependencies"];
	        this.devDependencies = source["devDependencies"];
	        this.raw = source["raw"];
	    }
	}
	export class KPMResult {
	    ok: boolean;
	    runId: string;
	    command: string;
	    output: string;
	    exitCode: number;
	    durationMs: number;
	    errors: string[];
	    cancelled: boolean;
	
	    static createFrom(source: any = {}) {
	        return new KPMResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ok = source["ok"];
	        this.runId = source["runId"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.durationMs = source["durationMs"];
	        this.errors = source["errors"];
	        this.cancelled = source["cancelled"];
	    }
	}
	export class KPMStatus {
	    available: boolean;
	    path?: string;
	    version?: string;
	    projectRoot?: string;
	    isProject: boolean;
	    hasLock: boolean;
	    cacheDir?: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new KPMStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.available = source["available"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.projectRoot = source["projectRoot"];
	        this.isProject = source["isProject"];
	        this.hasLock = source["hasLock"];
	        this.cacheDir = source["cacheDir"];
	        this.error = source["error"];
	    }
	}
	export class LSPServerInfo {
	    id: string;
	    lang: string;
	    root: string;
	    command: string;
	    pid: number;
	    // Go type: time
	    startedAt: any;
	    status: string;
	
	    static createFrom(source: any = {}) {
	        return new LSPServerInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.lang = source["lang"];
	        this.root = source["root"];
	        this.command = source["command"];
	        this.pid = source["pid"];
	        this.startedAt = this.convertValues(source["startedAt"], null);
	        this.status = source["status"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class LanguageProfile {
	    id: string;
	    markers: string[];
	    initializationOptions?: Record<string, any>;
	    settings?: Record<string, any>;
	
	    static createFrom(source: any = {}) {
	        return new LanguageProfile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.markers = source["markers"];
	        this.initializationOptions = source["initializationOptions"];
	        this.settings = source["settings"];
	    }
	}
	export class LintDiagnostic {
	    severity: string;
	    message: string;
	    ruleId?: string;
	    line: number;
	    column: number;
	    endLine?: number;
	    endColumn?: number;
	
	    static createFrom(source: any = {}) {
	        return new LintDiagnostic(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.severity = source["severity"];
	        this.message = source["message"];
	        this.ruleId = source["ruleId"];
	        this.line = source["line"];
	        this.column = source["column"];
	        this.endLine = source["endLine"];
	        this.endColumn = source["endColumn"];
	    }
	}
	export class WorkspaceToolchainState {
	    language: string;
	    lsp?: string;
	    formatter?: string;
	    linter?: string;
	    markers?: string[];
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceToolchainState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.language = source["language"];
	        this.lsp = source["lsp"];
	        this.formatter = source["formatter"];
	        this.linter = source["linter"];
	        this.markers = source["markers"];
	    }
	}
	export class WorkspaceFileTab {
	    name: string;
	    path: string;
	    content?: string;
	    category?: string;
	    isDir: boolean;
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceFileTab(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.content = source["content"];
	        this.category = source["category"];
	        this.isDir = source["isDir"];
	    }
	}
	export class ProjectWorkspaceState {
	    rootPath: string;
	    name: string;
	    activePath?: string;
	    tabs: WorkspaceFileTab[];
	    openDirs: string[];
	    toolchains: Record<string, WorkspaceToolchainState>;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProjectWorkspaceState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rootPath = source["rootPath"];
	        this.name = source["name"];
	        this.activePath = source["activePath"];
	        this.tabs = this.convertValues(source["tabs"], WorkspaceFileTab);
	        this.openDirs = source["openDirs"];
	        this.toolchains = this.convertValues(source["toolchains"], WorkspaceToolchainState, true);
	        this.updatedAt = source["updatedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RecentProject {
	    rootPath: string;
	    name: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new RecentProject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rootPath = source["rootPath"];
	        this.name = source["name"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class ResolvedReference {
	    kind: string;
	    target: string;
	    line?: number;
	
	    static createFrom(source: any = {}) {
	        return new ResolvedReference(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.target = source["target"];
	        this.line = source["line"];
	    }
	}
	export class ScrcpyOptions {
	    maxSize: number;
	    maxFps: number;
	    bitRateMbps: number;
	    noAudio: boolean;
	    record: string;
	    noClipboard: boolean;
	    fullscreen: boolean;
	    turnScreenOff: boolean;
	    camera: boolean;
	    wireless: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ScrcpyOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.maxSize = source["maxSize"];
	        this.maxFps = source["maxFps"];
	        this.bitRateMbps = source["bitRateMbps"];
	        this.noAudio = source["noAudio"];
	        this.record = source["record"];
	        this.noClipboard = source["noClipboard"];
	        this.fullscreen = source["fullscreen"];
	        this.turnScreenOff = source["turnScreenOff"];
	        this.camera = source["camera"];
	        this.wireless = source["wireless"];
	    }
	}
	export class ScrcpySession {
	    serial: string;
	    device: string;
	    pid: number;
	    command: string;
	    recording: string;
	    startedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ScrcpySession(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.serial = source["serial"];
	        this.device = source["device"];
	        this.pid = source["pid"];
	        this.command = source["command"];
	        this.recording = source["recording"];
	        this.startedAt = source["startedAt"];
	    }
	}
	export class TerminalProfile {
	    id: string;
	    kind: string;
	    label: string;
	    detail: string;
	    command: string;
	    serial: string;
	    deviceName: string;
	    available: boolean;
	    isDefault: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TerminalProfile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.kind = source["kind"];
	        this.label = source["label"];
	        this.detail = source["detail"];
	        this.command = source["command"];
	        this.serial = source["serial"];
	        this.deviceName = source["deviceName"];
	        this.available = source["available"];
	        this.isDefault = source["isDefault"];
	    }
	}
	export class TerminalShell {
	    value: string;
	    label: string;
	    command: string;
	    available: boolean;
	    isDefault: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TerminalShell(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.value = source["value"];
	        this.label = source["label"];
	        this.command = source["command"];
	        this.available = source["available"];
	        this.isDefault = source["isDefault"];
	    }
	}
	export class ToolStatus {
	    languageInstalled: boolean;
	    toolsInstalled: boolean;
	    missingTools: string[];
	    languageBinary: string;
	    installCommand: string;
	
	    static createFrom(source: any = {}) {
	        return new ToolStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.languageInstalled = source["languageInstalled"];
	        this.toolsInstalled = source["toolsInstalled"];
	        this.missingTools = source["missingTools"];
	        this.languageBinary = source["languageBinary"];
	        this.installCommand = source["installCommand"];
	    }
	}
	
	export class WorkspaceRegistry {
	    version: number;
	    lastOpenedRoot?: string;
	    projects: Record<string, ProjectWorkspaceState>;
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceRegistry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.lastOpenedRoot = source["lastOpenedRoot"];
	        this.projects = this.convertValues(source["projects"], ProjectWorkspaceState, true);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace types {
	
	export class FileItem {
	    name: string;
	    path: string;
	    isDir: boolean;
	    children?: FileItem[];
	
	    static createFrom(source: any = {}) {
	        return new FileItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.isDir = source["isDir"];
	        this.children = this.convertValues(source["children"], FileItem);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class FileResponse {
	    category: string;
	    content: string;
	
	    static createFrom(source: any = {}) {
	        return new FileResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.category = source["category"];
	        this.content = source["content"];
	    }
	}
	export class GitFileStatus {
	    path: string;
	    rel: string;
	    status: string;
	
	    static createFrom(source: any = {}) {
	        return new GitFileStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.rel = source["rel"];
	        this.status = source["status"];
	    }
	}
	export class GitStatusResult {
	    isRepo: boolean;
	    branch: string;
	    files: GitFileStatus[];
	
	    static createFrom(source: any = {}) {
	        return new GitStatusResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.isRepo = source["isRepo"];
	        this.branch = source["branch"];
	        this.files = this.convertValues(source["files"], GitFileStatus);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SearchMatch {
	    path: string;
	    line: number;
	    column: number;
	    preview: string;
	
	    static createFrom(source: any = {}) {
	        return new SearchMatch(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.line = source["line"];
	        this.column = source["column"];
	        this.preview = source["preview"];
	    }
	}

}

