// Copyright (c) Experiential Inc. and other XRP contributors.
// Open Source Software; GNU General Public License v.3.
//
// Firmware-loader resolution helpers.
//
// Projects declare *what* they install by friendly version ids and an optional
// local UF2; the actual files live under directory conventions and are listed
// in build-generated `files.json` manifests. This module turns a project.json
// document into a concrete, fully-resolved set of install instructions:
//   - the UF2 fetch URL
//   - the [deviceDestination, sourceUrl] entries to copy to the robot
//   - the XRPLib version label (used to stamp /lib/XRPLib/version.py)
//
// See public/firmware-loader/boards/spec.md (staged by web/scripts/fetch-xrp-firmware.mjs)
// for the on-disk format.
//
// Copied from Open-STEM/XRPWeb `src/utils/firmware-loader.ts` (GPL-3.0); only the asset base
// URL differs (specs/robot-setup.md).

import { siteAssetUrl } from "@/site/asset-url";

/**
 * App asset base. XRPWeb used `/public/` in dev and `./` in production; XRPCode serves the
 * website from the domain root (or `assetOrigin()` when running on the robot-served page, #109).
 */
const APP_BASE: string = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

/** Build a URL for a static asset relative to the app deployment root. */
export function appAssetUrl(relativePath: string): string {
    const clean = relativePath.replace(/^\//, '');
    return siteAssetUrl(`${APP_BASE}${clean}`);
}

export const FIRMWARE_LOADER_BASE = `${APP_BASE}firmware-loader/`;

/** Build a URL for a file under the firmware-loader public directory (evaluated lazily for `setAssetOrigin`, #109). */
export function firmwareLoaderUrl(relativeToFirmwareRoot: string): string {
    const clean = relativeToFirmwareRoot.replace(/^\//, '');
    return appAssetUrl(`firmware-loader/${clean}`);
}

/**
 * Resolve image/path strings from firmware-loader JSON manifests.
 * Accepts legacy `/firmware-loader/...`, `firmware-loader/...`, or paths
 * relative to the firmware-loader root (e.g. `images/board-xrp-beta.jpg`).
 */
export function resolveFirmwareLoaderPublicPath(urlOrPath: string): string {
    if (!urlOrPath) {
        return urlOrPath;
    }
    if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
        return urlOrPath;
    }
    const absolutePrefix = '/firmware-loader/';
    if (urlOrPath.startsWith(absolutePrefix)) {
        return firmwareLoaderUrl(urlOrPath.slice(absolutePrefix.length));
    }
    if (urlOrPath.startsWith('firmware-loader/')) {
        return appAssetUrl(urlOrPath);
    }
    if (!urlOrPath.startsWith('/')) {
        return firmwareLoaderUrl(urlOrPath);
    }
    return urlOrPath;
}

export type WizardAssetMap = Record<string, string>;

export function normalizeWizardAssetMap(map: WizardAssetMap): WizardAssetMap {
    return Object.fromEntries(
        Object.entries(map).map(([key, value]) => [key, resolveFirmwareLoaderPublicPath(value)]),
    );
}

/** One entry in a version registry (boards/XRPLib/index.json, micropython/index.json). */
export type FirmwareVersionEntry = {
    id: string;
    name: string;
    dir: string;
    version: string;
    /** UF2 filename inside the version directory (MicroPython registries only). */
    uf2?: string;
};

/** Parsed project.json. A project references shared versions by friendly id. */
export type FirmwareProjectDoc = {
    title: string;
    description?: string;
    /** Friendly id into the board's micropython-firmware/index.json (shared MicroPython firmware). */
    micropython?: string;
    /** Local UF2 path relative to the project dir (a project-specific firmware). */
    uf2?: string;
    /** Friendly id into the shared boards/XRPLib/index.json. */
    xrplib?: string;
    /** Optional project-specific extra files: [deviceDestinationPath, sourcePathRelativeToProjectDir]. */
    files?: [string, string][];
    /**
     * Optional files pulled from the XRPLib release this project references, for
     * boards that need part of a release the shared bundle leaves out (the
     * NanoXRP's buzzer.py). Sources are relative to the resolved release dir, so
     * bumping `xrplib` carries these along instead of pinning an old version.
     */
    xrplibFiles?: [string, string][];
};

/** Fully-resolved install instructions consumed by the install wizard. */
export type ResolvedInstall = {
    boardId: string;
    /** Fully-resolved, site-relative URL of the UF2 to flash. */
    uf2Url: string;
    /** [deviceDestinationPath, fullyResolvedSourceUrl] entries to copy after flashing. */
    libraryEntries: [string, string][];
    /** XRPLib version label written to /lib/XRPLib/version.py (undefined when no library copy). */
    xrplibVersion?: string;
};

/** Build a site-relative URL for a file under a firmware-loader subdirectory. */
function fileUrl(relDir: string, relPath: string): string {
    const cleanRel = relPath.startsWith('/') ? relPath.slice(1) : relPath;
    const encoded = cleanRel.split('/').map(encodeURIComponent).join('/');
    return `${FIRMWARE_LOADER_BASE}${relDir}${encoded}`;
}

async function fetchJson(url: string): Promise<unknown> {
    const r = await fetch(url);
    if (!r.ok) {
        throw new Error(`${url}: ${r.status} ${r.statusText}`);
    }
    return r.json();
}

/** Parse and lightly validate a project.json document. */
export function parseProjectDoc(raw: unknown): FirmwareProjectDoc {
    if (raw === null || typeof raw !== 'object') {
        throw new Error('Invalid project manifest');
    }
    const o = raw as Record<string, unknown>;
    if (typeof o.title !== 'string' || !o.title) {
        throw new Error('Invalid project manifest: missing title');
    }
    return {
        title: o.title,
        description: typeof o.description === 'string' ? o.description : undefined,
        micropython: typeof o.micropython === 'string' ? o.micropython : undefined,
        uf2: typeof o.uf2 === 'string' && o.uf2 ? o.uf2 : undefined,
        xrplib: typeof o.xrplib === 'string' ? o.xrplib : undefined,
        files: parseFileEntries(o.files, 'files'),
        xrplibFiles: parseFileEntries(o.xrplibFiles, 'xrplibFiles'),
    };
}

/** Validate an optional inline [deviceDest, sourceRel][] file list from project.json. */
function parseFileEntries(raw: unknown, field: string): [string, string][] | undefined {
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw)) {
        throw new Error(`Invalid project manifest: "${field}" must be an array`);
    }
    const out: [string, string][] = [];
    for (const e of raw) {
        if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== 'string' || typeof e[1] !== 'string') {
            throw new Error(
                `Invalid project manifest: "${field}" entries must be [string, string] pairs`,
            );
        }
        out.push([e[0], e[1]]);
    }
    return out;
}

/** A project is installable when it specifies a firmware source (shared MicroPython id or local UF2). */
export function isInstallable(doc: FirmwareProjectDoc): boolean {
    return Boolean(doc.micropython || doc.uf2);
}

function findVersionEntry(index: unknown, id: string, label: string): FirmwareVersionEntry {
    const versions = (index as { versions?: unknown })?.versions;
    if (!Array.isArray(versions)) {
        throw new Error(`Invalid version registry: ${label}`);
    }
    const entry = versions.find((v) => (v as { id?: string })?.id === id) as
        | FirmwareVersionEntry
        | undefined;
    if (!entry || typeof entry.dir !== 'string' || typeof entry.version !== 'string') {
        throw new Error(`Version id "${id}" not found in ${label}`);
    }
    return entry;
}

/**
 * Resolve a project.json into concrete install instructions by reading the
 * referenced version registries and the build-generated files.json manifests.
 *
 * @param boardId         e.g. "xrp-2350"
 * @param projectBaseDir  project dir relative to firmware-loader root, trailing slash
 *                        (e.g. "boards/xrp-2350/micropython/")
 * @param doc             parsed project.json
 */
export async function resolveInstall(
    boardId: string,
    projectBaseDir: string,
    doc: FirmwareProjectDoc,
): Promise<ResolvedInstall> {
    // --- Resolve the UF2 to flash ---
    let uf2Url: string;
    if (doc.micropython) {
        const idx = await fetchJson(
            firmwareLoaderUrl(`boards/${boardId}/micropython-firmware/index.json`),
        );
        const entry = findVersionEntry(idx, doc.micropython, `${boardId} micropython registry`);
        uf2Url = firmwareLoaderUrl(
            `boards/${boardId}/micropython-firmware/${entry.dir}/${entry.uf2 ?? 'firmware.uf2'}`,
        );
    } else if (doc.uf2) {
        uf2Url = firmwareLoaderUrl(`${projectBaseDir}${doc.uf2}`);
    } else {
        throw new Error('Project specifies no firmware (need "micropython" id or local "uf2")');
    }

    const libraryEntries: [string, string][] = [];
    let xrplibVersion: string | undefined;

    // --- Resolve the shared XRPLib release (optional) ---
    // An XRPLib release bundles the library plus the standard support files
    // (XRPLib/, ble/, phew/, XRPExamples/); its files.json already carries the
    // device destination for each file.
    if (doc.xrplib) {
        const idx = await fetchJson(firmwareLoaderUrl('boards/XRPLib/index.json'));
        const entry = findVersionEntry(idx, doc.xrplib, 'XRPLib registry');
        xrplibVersion = entry.version;
        const verDir = `boards/XRPLib/${entry.dir}/`;
        const files = await fetchJson(firmwareLoaderUrl(`${verDir}files.json`));
        if (Array.isArray(files)) {
            for (const e of files) {
                if (
                    Array.isArray(e) &&
                    e.length === 2 &&
                    typeof e[0] === 'string' &&
                    typeof e[1] === 'string'
                ) {
                    libraryEntries.push([e[0], fileUrl(verDir, e[1])]);
                }
            }
        }

        // Board-only files the shared bundle omits, taken from this same release.
        for (const [deviceDest, sourceRel] of doc.xrplibFiles ?? []) {
            libraryEntries.push([deviceDest, fileUrl(verDir, sourceRel)]);
        }
    }

    if (doc.xrplibFiles?.length && !doc.xrplib) {
        throw new Error('Invalid project manifest: "xrplibFiles" requires "xrplib"');
    }

    // --- Resolve project-specific extra files declared inline in project.json ---
    if (doc.files) {
        for (const [deviceDest, sourceRel] of doc.files) {
            libraryEntries.push([deviceDest, fileUrl(projectBaseDir, sourceRel)]);
        }
    }

    return { boardId, uf2Url, libraryEntries, xrplibVersion };
}
