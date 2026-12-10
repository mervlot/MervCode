export namespace main {
	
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
	
	    static createFrom(source: any = {}) {
	        return new LanguageProfile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.markers = source["markers"];
	        this.initializationOptions = source["initializationOptions"];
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

