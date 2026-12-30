import { nativeModule } from './host';

export interface AppRelease {
  versionCode: number;
  versionName: string;
  size: number;
  sha256: string;
  publishedAt: string;
}
export interface UpdateCheck {
  currentVersion: string;
  available: boolean;
  release: AppRelease | null;
}
interface AppUpdatePlugin {
  checkUpdate(): Promise<UpdateCheck>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<{ permissionRequired: boolean }>;
}
export const AppUpdater = nativeModule<AppUpdatePlugin>('AppUpdate');
