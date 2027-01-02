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
	
	
	export class CppBuildResult {
	    success: boolean;
	    command: string;
	    output: string;
	    binary?: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new CppBuildResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.success = source["success"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.binary = source["binary"];
	        this.error = source["error"];
	    }
	}
	export class CppConfig {
	    selectedToolchain: string;
	    compileCommandsDir?: string;
	    standardC?: string;
	    standardCxx?: string;
	
	    static createFrom(source: any = {}) {
	        return new CppConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.selectedToolchain = source["selectedToolchain"];
	        this.compileCommandsDir = source["compileCommandsDir"];
	        this.standardC = source["standardC"];
	        this.standardCxx = source["standardCxx"];
	    }
	}
	export class CppToolchainStatus {
	    id: string;
	    name: string;
	    kind: string;
	    compilerC: string;
	    compilerCxx: string;
	    version: string;
	    target: string;
	    installDir?: string;
	    binDir?: string;
	    includeDirs?: string[];
	    libDirs?: string[];
	    debugger?: string;
	    clangd?: string;
	    clangFormat?: string;
	    clangTidy?: string;
	    cmake?: string;
	    ninja?: string;
	    make?: string;
	    nasm?: string;
	    standardC: string;
	    standardCxx: string;
	    available: boolean;
	    managed: boolean;
	    source?: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new CppToolchainStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.compilerC = source["compilerC"];
	        this.compilerCxx = source["compilerCxx"];
	        this.version = source["version"];
	        this.target = source["target"];
	        this.installDir = source["installDir"];
	        this.binDir = source["binDir"];
	        this.includeDirs = source["includeDirs"];
	        this.libDirs = source["libDirs"];
	        this.debugger = source["debugger"];
	        this.clangd = source["clangd"];
	        this.clangFormat = source["clangFormat"];
	        this.clangTidy = source["clangTidy"];
	        this.cmake = source["cmake"];
	        this.ninja = source["ninja"];
	        this.make = source["make"];
	        this.nasm = source["nasm"];
	        this.standardC = source["standardC"];
	        this.standardCxx = source["standardCxx"];
	        this.available = source["available"];
	        this.managed = source["managed"];
	        this.source = source["source"];
	        this.error = source["error"];
	    }
	}
	export class CppEnvironment {
	    selectedId: string;
	    toolchains: CppToolchainStatus[];
	    clangd: string;
	    clangdPath: string;
	    cmakeVersion: string;
	    ninjaVersion: string;
	    nasmVersion: string;
	
	    static createFrom(source: any = {}) {
	        return new CppEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.selectedId = source["selectedId"];
	        this.toolchains = this.convertValues(source["toolchains"], CppToolchainStatus);
	        this.clangd = source["clangd"];
	        this.clangdPath = source["clangdPath"];
	        this.cmakeVersion = source["cmakeVersion"];
	        this.ninjaVersion = source["ninjaVersion"];
	        this.nasmVersion = source["nasmVersion"];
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
	export class CppToolchainPackage {
	    id: string;
	    name: string;
	    kind: string;
	    category?: string;
	    tool?: string;
	    buildKind?: string;
	    platform: string;
	    arch: string;
	    version: string;
	    source: string;
	    url: string;
	    archiveType: string;
	    sha256?: string;
	    license: string;
	    components: string[];
	    notes?: string;
	
	    static createFrom(source: any = {}) {
	        return new CppToolchainPackage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.category = source["category"];
	        this.tool = source["tool"];
	        this.buildKind = source["buildKind"];
	        this.platform = source["platform"];
	        this.arch = source["arch"];
	        this.version = source["version"];
	        this.source = source["source"];
	        this.url = source["url"];
	        this.archiveType = source["archiveType"];
	        this.sha256 = source["sha256"];
	        this.license = source["license"];
	        this.components = source["components"];
	        this.notes = source["notes"];
	    }
	}
	export class CppToolchainManifest {
	    package: CppToolchainPackage;
	    installedAt: string;
	    installPath: string;
	    binDir: string;
	    actualSha256?: string;
	    health: string;
	    healthError?: string;
	
	    static createFrom(source: any = {}) {
	        return new CppToolchainManifest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.package = this.convertValues(source["package"], CppToolchainPackage);
	        this.installedAt = source["installedAt"];
	        this.installPath = source["installPath"];
	        this.binDir = source["binDir"];
	        this.actualSha256 = source["actualSha256"];
	        this.health = source["health"];
	        this.healthError = source["healthError"];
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
	
	
	export class GoConfig {
	    goPath: string;
	    managedVersion: string;
	    managedRoot: string;
	    formatter: string;
	    linter: string;
	    goplsPath: string;
	    dlvPath: string;
	
	    static createFrom(source: any = {}) {
	        return new GoConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.goPath = source["goPath"];
	        this.managedVersion = source["managedVersion"];
	        this.managedRoot = source["managedRoot"];
	        this.formatter = source["formatter"];
	        this.linter = source["linter"];
	        this.goplsPath = source["goplsPath"];
	        this.dlvPath = source["dlvPath"];
	    }
	}
	export class GoStdlibInfo {
	    goroot: string;
	    srcDir: string;
	    docDir: string;
	    version: string;
	    available: boolean;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoStdlibInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.goroot = source["goroot"];
	        this.srcDir = source["srcDir"];
	        this.docDir = source["docDir"];
	        this.version = source["version"];
	        this.available = source["available"];
	        this.error = source["error"];
	    }
	}
	export class GoToolStatus {
	    id: string;
	    name: string;
	    path: string;
	    version: string;
	    installed: boolean;
	    required: boolean;
	    functional: boolean;
	    error?: string;
	    installable: boolean;
	    installHint?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoToolStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.installed = source["installed"];
	        this.required = source["required"];
	        this.functional = source["functional"];
	        this.error = source["error"];
	        this.installable = source["installable"];
	        this.installHint = source["installHint"];
	    }
	}
	export class GoWorkspaceInfo {
	    root: string;
	    file: string;
	    use: string[];
	    go?: string;
	    vendored: boolean;
	
	    static createFrom(source: any = {}) {
	        return new GoWorkspaceInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.file = source["file"];
	        this.use = source["use"];
	        this.go = source["go"];
	        this.vendored = source["vendored"];
	    }
	}
	export class GoModuleInfo {
	    root: string;
	    path: string;
	    goVersion: string;
	    toolchain?: string;
	    hasSum: boolean;
	    vendored: boolean;
	    dirs: string[];
	
	    static createFrom(source: any = {}) {
	        return new GoModuleInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.path = source["path"];
	        this.goVersion = source["goVersion"];
	        this.toolchain = source["toolchain"];
	        this.hasSum = source["hasSum"];
	        this.vendored = source["vendored"];
	        this.dirs = source["dirs"];
	    }
	}
	export class GoInstallation {
	    path: string;
	    root: string;
	    version: string;
	    goVersion: string;
	    os: string;
	    arch: string;
	    source: string;
	    managed: boolean;
	    functional: boolean;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoInstallation(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.root = source["root"];
	        this.version = source["version"];
	        this.goVersion = source["goVersion"];
	        this.os = source["os"];
	        this.arch = source["arch"];
	        this.source = source["source"];
	        this.managed = source["managed"];
	        this.functional = source["functional"];
	        this.error = source["error"];
	    }
	}
	export class GoEnvironment {
	    installations: GoInstallation[];
	    selected?: GoInstallation;
	    config: GoConfig;
	    goroot: string;
	    gopath: string;
	    gobin: string;
	    gomod: string;
	    gowork: string;
	    goos: string;
	    goarch: string;
	    cgoEnabled: boolean;
	    module?: GoModuleInfo;
	    workspace?: GoWorkspaceInfo;
	    vendor: boolean;
	    tools: GoToolStatus[];
	    stdlib: GoStdlibInfo;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.installations = this.convertValues(source["installations"], GoInstallation);
	        this.selected = this.convertValues(source["selected"], GoInstallation);
	        this.config = this.convertValues(source["config"], GoConfig);
	        this.goroot = source["goroot"];
	        this.gopath = source["gopath"];
	        this.gobin = source["gobin"];
	        this.gomod = source["gomod"];
	        this.gowork = source["gowork"];
	        this.goos = source["goos"];
	        this.goarch = source["goarch"];
	        this.cgoEnabled = source["cgoEnabled"];
	        this.module = this.convertValues(source["module"], GoModuleInfo);
	        this.workspace = this.convertValues(source["workspace"], GoWorkspaceInfo);
	        this.vendor = source["vendor"];
	        this.tools = this.convertValues(source["tools"], GoToolStatus);
	        this.stdlib = this.convertValues(source["stdlib"], GoStdlibInfo);
	        this.error = source["error"];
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
	
	
	export class GoProjectInfo {
	    root: string;
	    modulePath: string;
	    goVersion: string;
	    toolchain?: string;
	    hasMod: boolean;
	    hasSum: boolean;
	    hasWork: boolean;
	    workFile?: string;
	    use?: string[];
	    vendored: boolean;
	    dirs: string[];
	    packages?: string[];
	    stdlib: GoStdlibInfo;
	    selected?: GoInstallation;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoProjectInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.modulePath = source["modulePath"];
	        this.goVersion = source["goVersion"];
	        this.toolchain = source["toolchain"];
	        this.hasMod = source["hasMod"];
	        this.hasSum = source["hasSum"];
	        this.hasWork = source["hasWork"];
	        this.workFile = source["workFile"];
	        this.use = source["use"];
	        this.vendored = source["vendored"];
	        this.dirs = source["dirs"];
	        this.packages = source["packages"];
	        this.stdlib = this.convertValues(source["stdlib"], GoStdlibInfo);
	        this.selected = this.convertValues(source["selected"], GoInstallation);
	        this.error = source["error"];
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
	export class GoReleaseInfo {
	    version: string;
	    stable: boolean;
	    installed: boolean;
	    selected: boolean;
	    current: boolean;
	
	    static createFrom(source: any = {}) {
	        return new GoReleaseInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.stable = source["stable"];
	        this.installed = source["installed"];
	        this.selected = source["selected"];
	        this.current = source["current"];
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
	export class GoResult {
	    runId?: string;
	    command: string;
	    output: string;
	    exitCode: number;
	    success: boolean;
	    durationMs: number;
	    diagnostics?: LintDiagnostic[];
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new GoResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.runId = source["runId"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.success = source["success"];
	        this.durationMs = source["durationMs"];
	        this.diagnostics = this.convertValues(source["diagnostics"], LintDiagnostic);
	        this.error = source["error"];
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
	    jdtlsRunJdk?: JDKInfo;
	    jdtlsRequiredJava?: number;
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
	        this.jdtlsRunJdk = this.convertValues(source["jdtlsRunJdk"], JDKInfo);
	        this.jdtlsRequiredJava = source["jdtlsRequiredJava"];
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
	export class KotlinComponentStatus {
	    id: string;
	    name: string;
	    path?: string;
	    version?: string;
	    installed: boolean;
	    required: boolean;
	    functional: boolean;
	    error?: string;
	    installHint?: string;
	
	    static createFrom(source: any = {}) {
	        return new KotlinComponentStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.installed = source["installed"];
	        this.required = source["required"];
	        this.functional = source["functional"];
	        this.error = source["error"];
	        this.installHint = source["installHint"];
	    }
	}
	export class KotlinEnvironment {
	    compiler: KotlinComponentStatus;
	    runtime: KotlinComponentStatus;
	    stdlib: KotlinComponentStatus;
	    languageServer: KotlinComponentStatus;
	    javaRuntime: KotlinComponentStatus;
	    components: KotlinComponentStatus[];
	
	    static createFrom(source: any = {}) {
	        return new KotlinEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.compiler = this.convertValues(source["compiler"], KotlinComponentStatus);
	        this.runtime = this.convertValues(source["runtime"], KotlinComponentStatus);
	        this.stdlib = this.convertValues(source["stdlib"], KotlinComponentStatus);
	        this.languageServer = this.convertValues(source["languageServer"], KotlinComponentStatus);
	        this.javaRuntime = this.convertValues(source["javaRuntime"], KotlinComponentStatus);
	        this.components = this.convertValues(source["components"], KotlinComponentStatus);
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
	
	export class ProjectSummary {
	    rootPath: string;
	    name: string;
	    type: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new ProjectSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rootPath = source["rootPath"];
	        this.name = source["name"];
	        this.type = source["type"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class WorkspaceSelection {
	    startLineNumber: number;
	    startColumn: number;
	    endLineNumber: number;
	    endColumn: number;
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceSelection(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.startLineNumber = source["startLineNumber"];
	        this.startColumn = source["startColumn"];
	        this.endLineNumber = source["endLineNumber"];
	        this.endColumn = source["endColumn"];
	    }
	}
	export class WorkspaceEditorState {
	    line: number;
	    column: number;
	    selection?: WorkspaceSelection;
	    scrollTop?: number;
	    scrollLeft?: number;
	
	    static createFrom(source: any = {}) {
	        return new WorkspaceEditorState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.line = source["line"];
	        this.column = source["column"];
	        this.selection = this.convertValues(source["selection"], WorkspaceSelection);
	        this.scrollTop = source["scrollTop"];
	        this.scrollLeft = source["scrollLeft"];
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
	    editorState?: Record<string, WorkspaceEditorState>;
	    projectType?: string;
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
	        this.editorState = this.convertValues(source["editorState"], WorkspaceEditorState, true);
	        this.projectType = source["projectType"];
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
	export class RustConfig {
	    rustcPath: string;
	    cargoPath: string;
	    rustupPath: string;
	    analyzerPath: string;
	    rustfmtPath: string;
	    defaultProfile: string;
	    target: string;
	    toolchain: string;
	    offline: boolean;
	    locked: boolean;
	    features?: string[];
	    allFeatures?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new RustConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rustcPath = source["rustcPath"];
	        this.cargoPath = source["cargoPath"];
	        this.rustupPath = source["rustupPath"];
	        this.analyzerPath = source["analyzerPath"];
	        this.rustfmtPath = source["rustfmtPath"];
	        this.defaultProfile = source["defaultProfile"];
	        this.target = source["target"];
	        this.toolchain = source["toolchain"];
	        this.offline = source["offline"];
	        this.locked = source["locked"];
	        this.features = source["features"];
	        this.allFeatures = source["allFeatures"];
	    }
	}
	export class RustDependencyRequest {
	    root: string;
	    name: string;
	    version?: string;
	    path?: string;
	    git?: string;
	    branch?: string;
	    tag?: string;
	    rev?: string;
	    features?: string[];
	    optional?: boolean;
	    dev?: boolean;
	    build?: boolean;
	    noDefaultFeatures?: boolean;
	    package?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustDependencyRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.name = source["name"];
	        this.version = source["version"];
	        this.path = source["path"];
	        this.git = source["git"];
	        this.branch = source["branch"];
	        this.tag = source["tag"];
	        this.rev = source["rev"];
	        this.features = source["features"];
	        this.optional = source["optional"];
	        this.dev = source["dev"];
	        this.build = source["build"];
	        this.noDefaultFeatures = source["noDefaultFeatures"];
	        this.package = source["package"];
	    }
	}
	export class RustPackageInfo {
	    name: string;
	    version?: string;
	    manifestPath: string;
	    kind?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustPackageInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.version = source["version"];
	        this.manifestPath = source["manifestPath"];
	        this.kind = source["kind"];
	    }
	}
	export class RustProjectInfo {
	    root: string;
	    manifestPath?: string;
	    packageName?: string;
	    version?: string;
	    edition?: string;
	    workspace: boolean;
	    members?: string[];
	    packages: RustPackageInfo[];
	    dependencies?: string[];
	    selected?: RustInstallation;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustProjectInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.root = source["root"];
	        this.manifestPath = source["manifestPath"];
	        this.packageName = source["packageName"];
	        this.version = source["version"];
	        this.edition = source["edition"];
	        this.workspace = source["workspace"];
	        this.members = source["members"];
	        this.packages = this.convertValues(source["packages"], RustPackageInfo);
	        this.dependencies = source["dependencies"];
	        this.selected = this.convertValues(source["selected"], RustInstallation);
	        this.error = source["error"];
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
	export class RustToolStatus {
	    id: string;
	    name: string;
	    path: string;
	    version: string;
	    installed: boolean;
	    required: boolean;
	    functional: boolean;
	    error?: string;
	    installable: boolean;
	    installHint?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustToolStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.path = source["path"];
	        this.version = source["version"];
	        this.installed = source["installed"];
	        this.required = source["required"];
	        this.functional = source["functional"];
	        this.error = source["error"];
	        this.installable = source["installable"];
	        this.installHint = source["installHint"];
	    }
	}
	export class RustInstallation {
	    path: string;
	    root?: string;
	    version: string;
	    cargoPath?: string;
	    rustupPath?: string;
	    analyzerPath?: string;
	    rustfmtPath?: string;
	    source?: string;
	    functional: boolean;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustInstallation(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.root = source["root"];
	        this.version = source["version"];
	        this.cargoPath = source["cargoPath"];
	        this.rustupPath = source["rustupPath"];
	        this.analyzerPath = source["analyzerPath"];
	        this.rustfmtPath = source["rustfmtPath"];
	        this.source = source["source"];
	        this.functional = source["functional"];
	        this.error = source["error"];
	    }
	}
	export class RustEnvironment {
	    installations: RustInstallation[];
	    selected?: RustInstallation;
	    config: RustConfig;
	    tools: RustToolStatus[];
	    project?: RustProjectInfo;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustEnvironment(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.installations = this.convertValues(source["installations"], RustInstallation);
	        this.selected = this.convertValues(source["selected"], RustInstallation);
	        this.config = this.convertValues(source["config"], RustConfig);
	        this.tools = this.convertValues(source["tools"], RustToolStatus);
	        this.project = this.convertValues(source["project"], RustProjectInfo);
	        this.error = source["error"];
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
	
	
	
	export class RustResult {
	    runId?: string;
	    command: string;
	    output: string;
	    exitCode: number;
	    success: boolean;
	    durationMs: number;
	    diagnostics?: LintDiagnostic[];
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new RustResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.runId = source["runId"];
	        this.command = source["command"];
	        this.output = source["output"];
	        this.exitCode = source["exitCode"];
	        this.success = source["success"];
	        this.durationMs = source["durationMs"];
	        this.diagnostics = this.convertValues(source["diagnostics"], LintDiagnostic);
	        this.error = source["error"];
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
	    optionalMissingTools?: string[];
	    languageBinary: string;
	    installCommand?: string;
	    installHint?: string;
	    runtimePath?: string;
	    runtimeVersion?: string;
	    autoInstallable: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ToolStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.languageInstalled = source["languageInstalled"];
	        this.toolsInstalled = source["toolsInstalled"];
	        this.missingTools = source["missingTools"];
	        this.optionalMissingTools = source["optionalMissingTools"];
	        this.languageBinary = source["languageBinary"];
	        this.installCommand = source["installCommand"];
	        this.installHint = source["installHint"];
	        this.runtimePath = source["runtimePath"];
	        this.runtimeVersion = source["runtimeVersion"];
	        this.autoInstallable = source["autoInstallable"];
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

