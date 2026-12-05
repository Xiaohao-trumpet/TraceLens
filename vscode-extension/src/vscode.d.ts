// Minimal ambient declaration so extension.ts builds cleanly with zero external @types/vscode download.
declare module "vscode" {
  export const version: string;

  export interface Disposable {
    dispose(): unknown;
  }

  export class Uri {
    readonly scheme: string;
    readonly fsPath: string;
    readonly path: string;
    static file(path: string): Uri;
    static joinPath(base: Uri, ...pathSegments: string[]): Uri;
    toString(): string;
  }

  export interface ExtensionContext {
    readonly extensionUri: Uri;
    readonly subscriptions: Disposable[];
  }

  export interface CancellationToken {
    readonly isCancellationRequested: boolean;
  }

  export interface CustomDocument {
    readonly uri: Uri;
    dispose(): void;
  }

  export interface WebviewOptions {
    enableScripts?: boolean;
    localResourceRoots?: readonly Uri[];
  }

  export interface Webview {
    options: WebviewOptions;
    html: string;
    readonly cspSource: string;
    asWebviewUri(localResource: Uri): Uri;
    postMessage(message: unknown): Thenable<boolean>;
    onDidReceiveMessage: (
      listener: (e: unknown) => unknown,
      thisArgs?: unknown,
      disposables?: Disposable[]
    ) => Disposable;
  }

  export interface WebviewPanel {
    readonly webview: Webview;
    title: string;
    readonly active: boolean;
    readonly visible: boolean;
    reveal(viewColumn?: ViewColumn, preserveFocus?: boolean): void;
    onDidDispose: (listener: () => unknown) => Disposable;
    onDidChangeViewState: (listener: (e: { webviewPanel: WebviewPanel }) => unknown) => Disposable;
  }

  export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
  }

  export interface CustomReadonlyEditorProvider<T extends CustomDocument = CustomDocument> {
    openCustomDocument(
      uri: Uri,
      openContext: unknown,
      token: CancellationToken
    ): T | Thenable<T>;
    resolveCustomEditor(
      document: T,
      webviewPanel: WebviewPanel,
      token: CancellationToken
    ): void | Thenable<void>;
  }

  export namespace workspace {
    export const workspaceFolders: readonly { uri: Uri }[] | undefined;
    export function getConfiguration(section?: string): {
      get<T>(key: string, defaultValue?: T): T | undefined;
    };
  }

  export namespace window {
    export const activeTextEditor: { document: { uri: Uri } } | undefined;
    export function registerCustomEditorProvider(
      viewType: string,
      provider: CustomReadonlyEditorProvider,
      options?: { webviewOptions?: { retainContextWhenHidden?: boolean }; supportsMultipleEditorsPerDocument?: boolean }
    ): Disposable;
    export function createWebviewPanel(
      viewType: string,
      title: string,
      showOptions: ViewColumn,
      options?: WebviewOptions & { retainContextWhenHidden?: boolean }
    ): WebviewPanel;
    export function showOpenDialog(options?: {
      canSelectFiles?: boolean;
      canSelectFolders?: boolean;
      canSelectMany?: boolean;
      filters?: Record<string, string[]>;
      openLabel?: string;
    }): Thenable<Uri[] | undefined>;
    export function showInformationMessage(message: string): Thenable<string | undefined>;
    export function showWarningMessage(message: string): Thenable<string | undefined>;
    export function showErrorMessage(message: string): Thenable<string | undefined>;
  }

  export namespace commands {
    export function registerCommand(
      command: string,
      callback: (...args: unknown[]) => unknown
    ): Disposable;
    export function executeCommand<T = unknown>(
      command: string,
      ...rest: unknown[]
    ): Thenable<T>;
  }

  export namespace env {
    export const clipboard: {
      writeText(value: string): Thenable<void>;
    };
  }
}
