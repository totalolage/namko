// Types for the parts of the config plugin that tests exercise.
interface Receiver {
  readonly $: { readonly "android:name": string; readonly "android:exported"?: string };
}

export declare const PERMISSIONS: ReadonlyArray<string>;
export declare function registerUpdatePackage(contents: string): string;
export declare function addInstallReceiver(application: {
  readonly receiver?: ReadonlyArray<Receiver>;
}): { readonly receiver: ReadonlyArray<Receiver> };
export declare function nativeSources(): Readonly<Record<string, string>>;
