// @ts-nocheck -- ported XRPWeb code; the aliased @codingame "vscode" typings differ from our tsconfig (isolatedModules).
// Monaco service initialization (specs/coding-panel.md -> "monaco/setup.ts"); XRPWeb's
// `ensureMonacoInitialized` from `components/MonacoEditor.tsx`, unchanged apart from imports.
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { startLanguageClient } from './lsp-client';
import { crossOriginWorker } from './cross-origin-worker';
// `?worker&url`: Vite bundles the worker script and gives its URL (it must not be created with
// `new Worker(new URL(...))` here, because `crossOriginWorker` needs the URL as a value).
import editorWorkerUrl from 'monaco-editor/esm/vs/editor/editor.worker.js?worker&url';
import textMateWorkerUrl from '@codingame/monaco-vscode-textmate-service-override/worker?worker&url';
import '@codingame/monaco-vscode-python-default-extension';
import '@codingame/monaco-vscode-theme-defaults-default-extension';
import { initialize } from 'vscode/services';
import getLanguagesServiceOverride from '@codingame/monaco-vscode-languages-service-override';
import getThemeServiceOverride from '@codingame/monaco-vscode-theme-service-override';
import getTextMateServiceOverride from '@codingame/monaco-vscode-textmate-service-override';
import getKeybindingsServiceOverride from '@codingame/monaco-vscode-keybindings-service-override';
import getConfigurationServiceOverride, {
    updateUserConfiguration,
} from '@codingame/monaco-vscode-configuration-service-override';
// we need to import this so monaco-languageclient can use vscode-api
import 'vscode/localExtensionHost';
import { ExtensionHostKind, registerExtension } from '@codingame/monaco-vscode-api/extensions';
import { whenReady } from '@codingame/monaco-vscode-python-default-extension';

const languageId = 'python';

export type WorkerLoader = () => Worker;
const workerLoaders: Partial<Record<string, WorkerLoader>> = {
    TextEditorWorker: () => crossOriginWorker(editorWorkerUrl, { type: 'module' }),
    TextMateWorker: () => crossOriginWorker(textMateWorkerUrl, { type: 'module' }),
};

window.MonacoEnvironment = {
    getWorker: function (_moduleId, label) {
        console.log('getWorker', _moduleId, label);
        const workerFactory = workerLoaders[label];
        if (workerFactory != null) {
            return workerFactory();
        }
        throw new Error(`Worker ${label} not found`);
    },
};

let initPromise: Promise<void> | null = null;

export const ensureMonacoInitialized = (): Promise<void> => {
    if (initPromise) {
        return initPromise;
    }

    initPromise = (async () => {
        if (typeof window !== 'undefined') {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const monacoInstance = (monaco as any).default ?? monaco;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (window as any).monaco = monacoInstance;
            console.log('[MonacoEditor] window.monaco:', monacoInstance);
            if (!monacoInstance) {
                throw new Error('monaco instance is null or undefined');
            } else if (!monacoInstance.languages) {
                throw new Error('monaco.languages is undefined');
            }
        }
        try {
            console.log('[MonacoEditor] Calling initialize()');
            await initialize({
                ...getTextMateServiceOverride(),
                ...getThemeServiceOverride(),
                ...getConfigurationServiceOverride(),
                ...getKeybindingsServiceOverride(),
                ...getLanguagesServiceOverride(),
            });
            console.log('[MonacoEditor] initialize() completed');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (err: any) {
            if (err?.message?.includes('already been initialized')) {
                console.warn('[MonacoEditor] Monaco services already initialized. Ignoring.');
            } else {
                console.error('[MonacoEditor] Error initializing monaco services:', err);
                throw err;
            }
        }
        
        await whenReady();

        // extension configuration derived from:
        // https://github.com/microsoft/pyright/blob/main/packages/vscode-pyright/package.json
        // only a minimum is required to get pyright working
        const extension = {
            name: 'python-client',
            publisher: 'monaco-languageclient-project',
            version: '1.0.0',
            engines: {
                vscode: '^1.78.0',
            },
            contributes: {
                languages: [
                    {
                        id: languageId,
                        aliases: ['Python'],
                        extensions: ['.py', '.pyi'],
                    },
                ],
                commands: [
                    {
                        command: 'pyright.restartserver',
                        title: 'Pyright: Restart Server',
                        category: 'Pyright',
                    },
                    {
                        command: 'pyright.organizeimports',
                        title: 'Pyright: Organize Imports',
                        category: 'Pyright',
                    },
                ],
                keybindings: [
                    {
                        key: 'ctrl+k',
                        command: 'pyright.organizeimports',
                        when: 'editorTextFocus',
                    },
                ],
            },
        };

        registerExtension(extension, ExtensionHostKind.LocalProcess);
        console.log('[MonacoEditor] Extension registered');

        // start web socket lsp client to the Web Worker python server
        void startLanguageClient();
    })().catch(err => {
        // Reset promise on error so we can retry
        initPromise = null;
        throw err;
    });

    return initPromise;
};

export { monaco };
