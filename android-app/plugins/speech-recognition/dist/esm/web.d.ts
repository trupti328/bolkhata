import { WebPlugin } from '@capacitor/core';
import type { DownloadOnDeviceResult, OnDeviceStatus, PermissionStatus, SpeechRecognitionPlugin, UtteranceOptions } from './definitions';
export declare class SpeechRecognitionWeb extends WebPlugin implements SpeechRecognitionPlugin {
    available(): Promise<{
        available: boolean;
    }>;
    start(_options?: UtteranceOptions): Promise<{
        matches?: string[];
    }>;
    stop(): Promise<void>;
    getSupportedLanguages(): Promise<{
        languages: any[];
    }>;
    hasPermission(): Promise<{
        permission: boolean;
    }>;
    isListening(): Promise<{
        listening: boolean;
    }>;
    requestPermission(): Promise<void>;
    checkPermissions(): Promise<PermissionStatus>;
    requestPermissions(): Promise<PermissionStatus>;
    onDeviceStatus(_options?: {
        language?: string;
    }): Promise<OnDeviceStatus>;
    downloadOnDevice(_options?: {
        language?: string;
    }): Promise<DownloadOnDeviceResult>;
}
declare const SpeechRecognition: SpeechRecognitionWeb;
export { SpeechRecognition };
