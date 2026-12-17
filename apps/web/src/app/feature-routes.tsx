import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { DemoState, ModuleKey } from "@soho/contracts";
import type { ApiScope } from "../api-client";
import type { ScreenActions } from "../modules/types";

export type FeatureRouteProps = { data: DemoState; actions: ScreenActions; serverMode: boolean; scope?: ApiScope };
type FeatureRouteComponent = LazyExoticComponent<ComponentType<FeatureRouteProps>>;

export const featureScreens: Record<ModuleKey, FeatureRouteComponent> = {
  home: lazy(async () => { const { HomeScreen } = await import("../modules/home"); return { default: (props: FeatureRouteProps) => <HomeScreen data={props.data} actions={props.actions} /> }; }),
  books: lazy(async () => { const { BooksScreen } = await import("../modules/books"); return { default: (props: FeatureRouteProps) => <BooksScreen data={props.data} actions={props.actions} /> }; }),
  crm: lazy(async () => { const { CrmScreen } = await import("../modules/crm"); return { default: (props: FeatureRouteProps) => <CrmScreen data={props.data} actions={props.actions} /> }; }),
  people: lazy(async () => { const { PeopleScreen } = await import("../modules/people"); return { default: (props: FeatureRouteProps) => <PeopleScreen data={props.data} actions={props.actions} /> }; }),
  inventory: lazy(async () => { const { InventoryScreen } = await import("../modules/inventory"); return { default: (props: FeatureRouteProps) => <InventoryScreen data={props.data} actions={props.actions} /> }; }),
  desk: lazy(async () => { const { DeskScreen } = await import("../modules/desk"); return { default: (props: FeatureRouteProps) => <DeskScreen data={props.data} actions={props.actions} /> }; }),
  projects: lazy(async () => { const { ProjectsScreen } = await import("../modules/projects"); return { default: (props: FeatureRouteProps) => <ProjectsScreen data={props.data} actions={props.actions} /> }; }),
  cliq: lazy(async () => { const { CliqScreen } = await import("../modules/cliq"); return { default: (props: FeatureRouteProps) => <CliqScreen data={props.data} actions={props.actions} /> }; }),
  mail: lazy(async () => { const { MailScreen } = await import("../modules/mail"); return { default: (props: FeatureRouteProps) => <MailScreen data={props.data} actions={props.actions} /> }; }),
  reports: lazy(async () => { const { ReportsScreen } = await import("../modules/reports"); return { default: (props: FeatureRouteProps) => <ReportsScreen data={props.data} actions={props.actions} /> }; }),
  calendar: lazy(async () => { const { CalendarScreen } = await import("../modules/calendar"); return { default: (props: FeatureRouteProps) => <CalendarScreen data={props.data} /> }; }),
  files: lazy(async () => { const { FilesScreen } = await import("../modules/files"); return { default: (props: FeatureRouteProps) => <FilesScreen actions={props.actions} /> }; }),
  settings: lazy(async () => { const { SettingsScreen } = await import("../modules/settings"); return { default: (props: FeatureRouteProps) => <SettingsScreen data={props.data} actions={props.actions} serverMode={props.serverMode} {...(props.scope ? { scope: props.scope } : {})} /> }; }),
};
