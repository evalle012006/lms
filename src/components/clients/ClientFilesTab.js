// src/components/clients/ClientFilesTab.js
// "Files" tab inside ClientDetailPage.
// Self-fetching (same pattern as LafCiHistoryTab): receives `client`, pulls from
// /api/v2/clients/files. Every file is tagged with the stage it was uploaded in
// (Application, CI, Loan, ...) and opens in an in-app viewer — images and PDFs inline,
// anything else (Word/Excel/etc.) offers a download since browsers can't render it.

import React, { useState, useEffect, useMemo } from 'react';
import moment from 'moment';
import { Paperclip as PaperClipIcon, File as DocumentIcon, FileText as DocumentTextIcon, Image as PhotoIcon, X as XMarkIcon, Download as ArrowDownTrayIcon, ExternalLink as ArrowTopRightOnSquareIcon } from 'lucide-react';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { useSignedUrl } from 'hooks/useSignedUrl';
import Spinner from '../Spinner';

const STAGE_META = {
    application: { label: 'Application', cls: 'bg-blue-100 text-blue-800' },
    ci:          { label: 'CI',          cls: 'bg-purple-100 text-purple-800' },
    loan:        { label: 'Loan',        cls: 'bg-green-100 text-green-800' },
    face:        { label: 'Face enrollment', cls: 'bg-pink-100 text-pink-800' },
    program:     { label: 'Program',     cls: 'bg-amber-100 text-amber-800' },
    client:      { label: 'Client record', cls: 'bg-gray-100 text-gray-700' },
};

const KIND_FILTERS = [
    { id: 'all',      label: 'All types' },
    { id: 'image',    label: 'Images' },
    { id: 'pdf',      label: 'PDF' },
    { id: 'document', label: 'Documents' },
];

function StageBadge({ stage }) {
    const m = STAGE_META[stage] || STAGE_META.client;
    return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${m.cls}`}>
            {m.label}
        </span>
    );
}

// Photo-key columns can have no extension, so 'unknown' is treated as an image.
const isImage = (f) => f.kind === 'image' || f.kind === 'unknown';

function FileIcon({ kind, className = 'w-10 h-10' }) {
    if (kind === 'pdf') return <DocumentTextIcon className={`${className} text-red-400`} />;
    if (kind === 'document') return <DocumentIcon className={`${className} text-blue-400`} />;
    return <PhotoIcon className={`${className} text-gray-300`} />;
}

function FileTile({ file, onOpen }) {
    const { signedUrl, loading } = useSignedUrl(isImage(file) ? file.key : null);
    const [broken, setBroken] = useState(false);

    return (
        <button
            type="button"
            onClick={() => onOpen(file)}
            className="text-left bg-white border border-gray-200 rounded-xl overflow-hidden
                hover:border-primary-2 hover:shadow-sm transition"
        >
            <div className="aspect-square bg-gray-100 flex items-center justify-center">
                {isImage(file) ? (
                    loading ? <div className="w-full h-full animate-pulse bg-gray-200" />
                    : signedUrl && !broken
                        ? <img src={signedUrl} alt={file.label} className="w-full h-full object-cover"
                               onError={() => setBroken(true)} />
                        : <FileIcon kind="image" />
                ) : (
                    <FileIcon kind={file.kind} />
                )}
            </div>
            <div className="p-3 space-y-1">
                <p className="text-sm font-medium text-gray-800 truncate" title={file.name}>{file.label}</p>
                {file.kind !== 'image' && file.kind !== 'unknown' && (
                    <p className="text-[11px] text-gray-500 truncate" title={file.name}>{file.name}</p>
                )}
                <StageBadge stage={file.stage} />
                {file.source?.text && (
                    <p className="text-[11px] text-gray-500 truncate" title={file.source.text}>{file.source.text}</p>
                )}
                {file.date && (
                    <p className="text-[11px] text-gray-400">{moment(file.date).format('MMM D, YYYY')}</p>
                )}
            </div>
        </button>
    );
}

function FileViewer({ file, onClose }) {
    const { signedUrl, loading } = useSignedUrl(file.key);

    useEffect(() => {
        const onKey = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
            <div className="bg-white rounded-xl w-full max-w-5xl h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-gray-200">
                    <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900 truncate">{file.label} · {file.name}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                            <StageBadge stage={file.stage} />
                            {file.source?.text && <span className="text-xs text-gray-500 truncate">{file.source.text}</span>}
                            {file.date && <span className="text-xs text-gray-400">{moment(file.date).format('MMM D, YYYY')}</span>}
                        </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        {signedUrl && (
                            <>
                                <a href={signedUrl} target="_blank" rel="noopener noreferrer"
                                   className="p-2 text-gray-500 hover:text-gray-800" title="Open in new tab">
                                    <ArrowTopRightOnSquareIcon className="w-5 h-5" />
                                </a>
                                <a href={signedUrl} download={file.name}
                                   className="p-2 text-gray-500 hover:text-gray-800" title="Download">
                                    <ArrowDownTrayIcon className="w-5 h-5" />
                                </a>
                            </>
                        )}
                        <button onClick={onClose} className="p-2 text-gray-500 hover:text-gray-800" title="Close">
                            <XMarkIcon className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                <div className="flex-1 min-h-0 bg-gray-50 flex items-center justify-center overflow-auto">
                    {loading || !signedUrl ? (
                        <p className="text-sm text-gray-400">{loading ? 'Loading…' : 'File unavailable.'}</p>
                    ) : file.kind === 'pdf' ? (
                        <iframe src={signedUrl} title={file.name} className="w-full h-full border-0" />
                    ) : isImage(file) ? (
                        <img src={signedUrl} alt={file.label} className="max-w-full max-h-full object-contain" />
                    ) : (
                        <div className="text-center p-8">
                            <FileIcon kind={file.kind} className="w-16 h-16 mx-auto mb-3" />
                            <p className="text-sm text-gray-600 mb-4">
                                This file type can't be previewed in the browser.
                            </p>
                            <a href={signedUrl} download={file.name}
                               className="inline-flex items-center px-4 py-2 rounded-lg bg-primary-1 text-white text-sm">
                                <ArrowDownTrayIcon className="w-4 h-4 mr-2" /> Download
                            </a>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

const ClientFilesTab = ({ client }) => {
    const [files, setFiles]       = useState([]);
    const [loading, setLoading]   = useState(false);
    const [stage, setStage]       = useState('all');
    const [kind, setKind]         = useState('all');
    const [openFile, setOpenFile] = useState(null);

    useEffect(() => {
        if (!client?._id) return;
        let cancelled = false;
        (async () => {
            setLoading(true);
            try {
                const res = await fetchWrapper.get(getApiBaseUrl() + 'clients/files?clientId=' + client._id);
                if (!cancelled) setFiles(res.success ? (res.files || []) : []);
            } catch (error) {
                console.error('Error fetching client files:', error);
                if (!cancelled) setFiles([]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [client?._id]);

    const stageCounts = useMemo(() => {
        const c = {};
        files.forEach(f => { c[f.stage] = (c[f.stage] || 0) + 1; });
        return c;
    }, [files]);

    const visible = useMemo(() => files.filter(f =>
        (stage === 'all' || f.stage === stage) &&
        (kind === 'all' || (kind === 'image' ? isImage(f) : f.kind === kind))
    ), [files, stage, kind]);

    return (
        <div className="bg-white rounded-lg border border-gray-200">
            <div className="p-6 border-b border-gray-200">
                <div className="flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-center">
                        <PaperClipIcon className="w-5 h-5 text-gray-400 mr-2" />
                        <h3 className="text-lg font-semibold text-gray-900">Files</h3>
                        <span className="ml-2 text-sm text-gray-400">({files.length})</span>
                    </div>
                    <select value={kind} onChange={(e) => setKind(e.target.value)}
                        className="text-sm border border-gray-300 rounded-lg px-3 py-1.5">
                        {KIND_FILTERS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                    </select>
                </div>
                <div className="flex flex-wrap gap-2 mt-4">
                    {[['all', 'All', files.length], ...Object.entries(STAGE_META)
                        .filter(([id]) => stageCounts[id])
                        .map(([id, m]) => [id, m.label, stageCounts[id]])].map(([id, label, n]) => (
                        <button key={id} onClick={() => setStage(id)}
                            className={`px-3 py-1 rounded-full text-xs font-medium border transition
                                ${stage === id ? 'bg-primary-1 text-white border-primary-1'
                                               : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'}`}>
                            {label} ({n})
                        </button>
                    ))}
                </div>
            </div>

            <div className="p-6">
                {loading ? (
                    <div className="py-12 flex justify-center"><Spinner /></div>
                ) : visible.length === 0 ? (
                    <div className="text-center py-10 text-gray-400">
                        <PaperClipIcon className="w-10 h-10 mx-auto mb-2 opacity-30" />
                        <p className="text-sm">{files.length === 0 ? 'No files on record for this client.' : 'No files match these filters.'}</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-4">
                        {visible.map(f => <FileTile key={f.id + f.key} file={f} onOpen={setOpenFile} />)}
                    </div>
                )}
            </div>

            {openFile && <FileViewer file={openFile} onClose={() => setOpenFile(null)} />}
        </div>
    );
};

export default ClientFilesTab;
