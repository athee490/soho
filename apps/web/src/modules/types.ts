import type { DemoState, ModuleKey } from "@soho/contracts";

export type CollectionKey = Exclude<keyof DemoState, "audit">;
export type ScreenActions = {
  create: (module: ModuleKey, entity: string, values: Record<string, unknown>) => void;
  patch: (collection: CollectionKey, id: string, changes: Record<string, unknown>) => void;
  toast: (message: string) => void;
  exportRows: (filename: string, rows: Record<string, unknown>[]) => void;
  openCreate: (module: ModuleKey, entity: string) => void;
};
export type ModuleScreenProps = { data: DemoState; actions: ScreenActions };
