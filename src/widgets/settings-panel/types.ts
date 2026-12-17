import { IApiSettings, RoleVoiceMap } from '@shared/services/storage-service/settings';

export type SettingFieldValue = string | boolean | number | RoleVoiceMap;

export type TestStatus = "idle" | "testing" | "success" | "error";

export interface AutoSyncNotice {
    type: 'idle' | 'syncing' | 'success' | 'error';
    message: string;
    syncedAt?: string;
}

export interface SettingsPanelState {
    settings: IApiSettings;
    testStatus: TestStatus;
    testMessage: string;
    saved: boolean;
    models: string[];
    loadingModels: boolean;
    showModelDropdown: boolean;
    ttsTestStatus: TestStatus;
    ttsTestMessage: string;
    autoSyncNotice: AutoSyncNotice;
}

export interface SettingsPanelActions {
    handleChange: (field: keyof IApiSettings, value: SettingFieldValue) => void;
    handleImportSettings: (nextSettings: IApiSettings) => void;
    handleSave: () => void;
    handleTest: () => Promise<void>;
    handleFetchModels: () => Promise<void>;
    handleTtsTest: () => Promise<void>;
    handleSelectModel: (model: string) => void;
    setShowModelDropdown: (show: boolean) => void;
}
