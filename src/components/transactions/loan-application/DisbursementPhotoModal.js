// src/components/transactions/loan-application/DisbursementPhotoModal.js
// Changes:
// 1. Modal wider: max-w-2xl
// 2. Staff biometric: optional-with-warning when approver has none registered.
// 3. Face verification retry fix: reset result + restart camera properly.
// 4. Multi-client batch support: client face verification is now a per-client
//    queue. Clients on a v2 branch who never went through the new LAF flow
//    (no promoted temporaryLoanApplications record) are skipped, with the
//    reason shown to the user and passed to onConfirm for audit purposes.
// 5. Flow-status check uses the batch clients/flow-status endpoint
//    (checks temporaryLoanApplications.status === 'promoted' with
//    promotedClientId OR existingClientId matching) instead of a
//    non-existent per-client field.

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useSelector } from 'react-redux';
import { X as XMarkIcon, CircleCheck as CheckCircleIcon, TriangleAlert as ExclamationTriangleIcon } from 'lucide-react';
import { Fingerprint } from 'lucide-react';
import { toast } from 'react-toastify';
import { fetchWrapper } from '@/lib/fetch-wrapper';
import { getApiBaseUrl } from '@/lib/constants';
import { useBiometric } from '@/hooks/useBiometric';
import ButtonSolid from '@/lib/ui/ButtonSolid';
import ButtonOutline from '@/lib/ui/ButtonOutline';
import Spinner from '@/components/Spinner';
import FaceVerifyStep from '@/components/transactions/loan-application/FaceVerifyStep';
import PhotoCapture from '@/components/clients/PhotoCapture';
import LafCiGallery from '@/components/transactions/loan-application/LafCiGallery';
import FaceVerifyComparisonPanel from '@/components/transactions/loan-application/FaceVerifyComparisonPanel';
import DisbursementClientPhotoStep from '@/components/transactions/loan-application/DisbursementClientPhotoStep';
import { canApproveFaceRecapture, MIN_RECAPTURE_REASON_LENGTH } from '@/lib/face-recapture-utils';
import { isSystemAdmin } from '@/lib/ci-roles'; // used by canSkip below — skip this line if it's already imported
import { uploadFetch } from '@/lib/upload-fetch';

const DisbursementPhotoModal = ({
    show,
    loans = [],
    onConfirm, // (photoKey, approverId, skippedClientIds: string[]) => void
    onCancel,
}) => {
    const currentUser            = useSelector(s => s.user.data);
    const currentBranch          = useSelector(s => s.branch.data);
    const requireClientBiometric = useSelector(
        s => s.systemSettings?.data?.requireClientBiometric ?? true
    );
    const requireStaffBiometric  = useSelector(
        s => s.systemSettings?.data?.requireStaffBiometric ?? true
    );
    // Off unless root enabled it in System Settings (the server enforces this too)
    const faceRecaptureEnabled   = useSelector(
        s => s.systemSettings?.data?.allowFaceRecapture ?? false
    );
    const { authenticateWithBiometric, loading: biometricLoading } = useBiometric();

    // ── Photo state ──────────────────────────────────────────────────────
    const [photo,     setPhoto]     = useState(null);
    const [photoFile, setPhotoFile] = useState(null);
    const [photoKey,  setPhotoKey]  = useState(null);
    const [uploading, setUploading] = useState(false);

    // ── Approver state ───────────────────────────────────────────────────
    const [approverList,     setApproverList]     = useState([]);
    const [approverId,       setApproverId]       = useState('');
    const [approversLoading, setApproversLoading] = useState(false);

    // ── Staff biometric ──────────────────────────────────────────────────
    const [biometricVerified,  setBiometricVerified]  = useState(false);
    const [biometricRequired,  setBiometricRequired]  = useState(false);
    const [selectedApprover,   setSelectedApprover]   = useState(null);

    // ── Client face verification — per-client queue ─────────────────────
    // clientStatusMap: clientId -> { faceTemplate, needsVerification, reason }
    const [clientStatusMap, setClientStatusMap] = useState({});
    const [statusLoaded,    setStatusLoaded]    = useState(false);
    const [verificationQueue, setVerificationQueue] = useState([]); // loans needing a check, in order
    const [verifyIndex,     setVerifyIndex]     = useState(0);
    const [faceMatchScores, setFaceMatchScores] = useState({}); // clientId -> score
    const [mismatchCounts,  setMismatchCounts]  = useState({}); // clientId -> failed attempts this session (UX only; server re-checks)
    const [recapturedClients, setRecapturedClients] = useState({}); // clientId -> new reference version
    const [overrideAsk,    setOverrideAsk]    = useState(false);
    const [overrideReason, setOverrideReason] = useState('');
    const [overrideBusy,   setOverrideBusy]   = useState(false);
    // FIX issue 4: key to force full remount of FaceVerifyStep on retry
    const [faceVerifyKey,   setFaceVerifyKey]   = useState(0);

    // Offline mode (branches.skipClientFaceVerify): a saved client photo replaces face verification.
    // Resolved from the server per branch, never from the logged-in user's cached branch.
    const [photoModeBranches, setPhotoModeBranches] = useState({}); // branchId -> true/false
    const [clientPhotoKeys,   setClientPhotoKeys]   = useState({}); // clientId -> saved photo key

    const [confirming, setConfirming] = useState(false);

    const roleMap = {
        branch_manager:   'BM',
        area_admin:       'AM',
        regional_manager: 'RM',
        deputy_director:  'OD',
    };

    const getClientId = (loan) => loan?.clientId || loan?.client?._id;
    const getClientName = (loan) => loan?.fullName || loan?.clientName ||
        `${loan?.client?.firstName || ''} ${loan?.client?.lastName || ''}`.trim();

    // ── Reset on open ────────────────────────────────────────────────────
    useEffect(() => {
        if (!show) return;
        setPhoto(null); setPhotoFile(null); setPhotoKey(null);
        setApproverId(currentUser?._id || '');
        setBiometricVerified(false);
        setBiometricRequired(false);
        setSelectedApprover(null);
        setClientStatusMap({});
        setStatusLoaded(false);
        setVerificationQueue([]);
        setVerifyIndex(0);
        setFaceMatchScores({});
        setMismatchCounts({});
        setRecapturedClients({});
        setOverrideAsk(false);
        setOverrideReason('');
        setFaceVerifyKey(0);
        setPhotoModeBranches({});
        setClientPhotoKeys({});
    }, [show, currentUser]);

    // ── Load flow-status + branch offline-mode flag (+ faceTemplates, only when verifying faces) ──
    useEffect(() => {
        if (!show || !loans?.length) return;

        if (!requireClientBiometric) {
            setStatusLoaded(true);
            setVerificationQueue([]);
            return;
        }

        setStatusLoaded(false);

        const clientIds = [...new Set(loans.map(getClientId).filter(Boolean))];
        if (clientIds.length === 0) {
            setStatusLoaded(true);
            setVerificationQueue([]);
            return;
        }
        const branchIds = [...new Set(loans.map(l => l.branchId).filter(Boolean))];

        let cancelled = false;

        const buildQueue = (map) => {
            const seen = new Set();
            return loans.filter(l => {
                const cid = getClientId(l);
                if (!cid || seen.has(cid)) return false;
                if (!map[cid]?.needsVerification) return false;
                seen.add(cid);
                return true;
            });
        };

        (async () => {
            try {
                // Stage 1 — both calls are tiny. If the offline-mode lookup fails we fall back to the
                // stricter, current behaviour (normal face verification); the server decides anyway.
                const [flowStatusRes, modeRes] = await Promise.all([
                    fetchWrapper.get(
                        getApiBaseUrl() + 'clients/flow-status?' +
                        new URLSearchParams({ clientIds: clientIds.join(',') })
                    ),
                    branchIds.length
                        ? fetchWrapper.get(
                            getApiBaseUrl() + 'branches/face-verify-mode?' +
                            new URLSearchParams({ branchIds: branchIds.join(',') })
                          ).catch(() => null)
                        : Promise.resolve(null),
                ]);
                const modeMap   = modeRes?.success ? (modeRes.modeMap || {}) : {};
                const photoMode = loans.every(l => modeMap[l.branchId] === true);

                // Stage 2 — face templates are only needed for real face verification.
                const clientRecords = photoMode
                    ? clientIds.map(id => ({ id, record: null }))
                    : await Promise.all(
                        clientIds.map(id =>
                            fetchWrapper.get(getApiBaseUrl() + `clients/face-template?clientId=${encodeURIComponent(id)}`)
                                .then(res => ({ id, record: res.success ? { faceTemplate: res.faceTemplate } : null }))
                                .catch(() => ({ id, record: null }))
                        )
                      );

                const statusMap = flowStatusRes?.success ? (flowStatusRes.statusMap || {}) : {};

                const map = {};
                clientRecords.forEach(({ id, record }) => {
                    let faceTemplate = null;
                    const raw = record?.faceTemplate;
                    if (raw) {
                        try {
                            const parsed = JSON.parse(raw);
                            if (Array.isArray(parsed) && parsed.length === 128) faceTemplate = parsed;
                        } catch { /* leave null */ }
                    }

                    // statusMap[id] === true  → client went through the new LAF flow (promoted temp application found)
                    // statusMap[id] === false → no matching promoted record found
                    // Fail-safe: no entry at all → treat as "went through flow" so verification still runs.
                    const wentThroughNewFlow = statusMap.hasOwnProperty(id) ? statusMap[id] : true;
                    const skip = !wentThroughNewFlow;

                    map[id] = {
                        faceTemplate,
                        needsVerification: !skip,
                        reason: skip ? 'legacy_flow' : null,
                    };
                });

                if (cancelled) return;
                setPhotoModeBranches(modeMap);
                setClientStatusMap(map);
                setVerificationQueue(buildQueue(map));
                setVerifyIndex(0);
                setStatusLoaded(true);
            } catch {
                // Total failure — fail safe: require verification for everyone (normal face flow),
                // don't silently skip a biometric control because a fetch broke.
                if (cancelled) return;
                const map = {};
                clientIds.forEach(id => {
                    map[id] = { faceTemplate: null, needsVerification: true, reason: null };
                });
                setPhotoModeBranches({});
                setClientStatusMap(map);
                const seen = new Set();
                setVerificationQueue(loans.filter(l => {
                    const cid = getClientId(l);
                    if (!cid || seen.has(cid)) return false;
                    seen.add(cid);
                    return true;
                }));
                setVerifyIndex(0);
                setStatusLoaded(true);
            }
        })();

        return () => { cancelled = true; };
    }, [show, loans, requireClientBiometric, currentBranch]);

    // ── Load approvers ───────────────────────────────────────────────────
    useEffect(() => {
        if (!show || !currentUser?.designatedBranch) return;
        setApproversLoading(true);
        fetchWrapper
            .get(getApiBaseUrl() + 'users/approvers?' +
                new URLSearchParams({ branchCode: currentUser.designatedBranch }))
            .then(r => {
                if (r.success) {
                    const admins = (r.users || [])
                        .map(u => ({
                            ...u,
                            label: `${roleMap[u.role?.shortCode] || 'STAFF'} — ${u.firstName} ${u.lastName}`,
                        }))
                        .sort((a, b) => (a.role?.rep || 99) - (b.role?.rep || 99));
                    setApproverList(admins);
                    const defaultId = currentUser._id || '';
                    setApproverId(defaultId);
                    const me = admins.find(u => u._id === defaultId);
                    setBiometricRequired(requireStaffBiometric && !!(me?.hasBiometric));
                    setSelectedApprover(me || null);
                }
            })
            .catch(() => {})
            .finally(() => setApproversLoading(false));
    }, [show, currentUser]);

    const handleApproverSelect = (userId) => {
        setApproverId(userId);
        setBiometricVerified(false);
        const selected = approverList.find(u => u._id === userId);
        setSelectedApprover(selected || null);
        const isCurrentUser = userId === currentUser?._id;
        setBiometricRequired(requireStaffBiometric && isCurrentUser && !!(selected?.hasBiometric));
    };

    // ── Photo handlers ───────────────────────────────────────────────────
    const uploadPhoto = useCallback(async (file) => {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('origin', 'disbursement');
        formData.append('uuid', loans[0]?._id || `disbursement${Date.now()}`);
        const res  = await uploadFetch({ method: 'POST', body: formData });
        const ct   = res.headers.get('content-type') || '';
        if (!ct.includes('application/json'))
            throw new Error(res.status === 413 ? 'Photo is too large.' : `Upload error (${res.status}).`);
        const data = await res.json();
        if (!data.fileKey) throw new Error(data.error || 'Upload failed.');
        return data.fileKey;
    }, [loans]);

    // ── Staff biometric scan ──────────────────────────────────────────────
    const handleBiometricScan = async () => {
        const result = await authenticateWithBiometric(approverId);
        if (result.success) {
            setBiometricVerified(true);
            toast.success('Identity verified.');
        } else if (!result.cancelled) {
            toast.error(result.error || 'Biometric verification failed.');
        }
    };

    // ── Client face verification handlers ─────────────────────────────────
    const currentVerifyLoan = verificationQueue[verifyIndex];

    // Offline mode applies only when EVERY loan is on a flagged branch. A mixed batch uses the normal
    // face flow (the server accepts either proof for flagged branches).
    const isPhotoMode = loans.length > 0 && loans.every(l => photoModeBranches[l.branchId] === true);
    const currentPhotoLoan = isPhotoMode
        ? verificationQueue.find(l => !clientPhotoKeys[getClientId(l)])
        : null;
    const clientFaceDone = requireClientBiometric
        ? (isPhotoMode
            ? verificationQueue.every(l => !!clientPhotoKeys[getClientId(l)])
            : verifyIndex >= verificationQueue.length)
        : true;

    const handleClientPhotoSaved = (clientId, key) =>
        setClientPhotoKeys(prev => ({ ...prev, [clientId]: key }));

    const handleClientEnrolled = async ({ faceTemplate, faceEnrolledAt, photoKey, livenessScore }) => {
        const cid = getClientId(currentVerifyLoan);
        if (cid) {
            try {
                const enrollRes = await fetchWrapper.post(getApiBaseUrl() + 'clients/enroll-face', {
                    clientId: cid, faceTemplate, faceEnrolledAt, photoKey, livenessScore,
                    loanId: currentVerifyLoan?._id,
                });
                // These endpoints answer 200 + success:false (never 403), so check the flag
                if (!enrollRes?.success) {
                    toast.error(enrollRes?.message || 'Failed to save face enrollment.');
                    return; // don't advance the queue
                }
                toast.success(`Face enrolled for ${getClientName(currentVerifyLoan)}.`);
            } catch {
                toast.error('Failed to save face enrollment. Please try again.');
                return; // don't advance the queue on failure
            }
            setFaceMatchScores(prev => ({ ...prev, [cid]: null })); // no match score for a fresh enrollment
        }
        setVerifyIndex(i => i + 1);
        setFaceVerifyKey(k => k + 1);
    };

    const handleClientVerified = (result) => {
        const cid = getClientId(currentVerifyLoan);
        if (cid) {
            setFaceMatchScores(prev => ({ ...prev, [cid]: result?.faceMatchScore ?? null }));
        }
        setVerifyIndex(i => i + 1);
        setFaceVerifyKey(k => k + 1); // fresh mount for next client too
    };

    const handleClientSkipped = () => {
        const cid = getClientId(currentVerifyLoan);
        if (cid) {
            setFaceMatchScores(prev => ({ ...prev, [cid]: null }));
        }
        setVerifyIndex(i => i + 1);
        setFaceVerifyKey(k => k + 1);
    };

    const handleClientMismatch = () => {
        const cid = getClientId(currentVerifyLoan);
        if (!cid) return;
        setMismatchCounts(prev => ({ ...prev, [cid]: (prev[cid] || 0) + 1 }));
    };

    const handleClientRecaptured = async ({ faceTemplate, photoKey, livenessScore, reason }) => {
        const cid = getClientId(currentVerifyLoan);
        if (!cid) return;
        try {
            const res = await fetchWrapper.post(getApiBaseUrl() + 'clients/recapture-face', {
                clientId: cid,
                loanId: currentVerifyLoan?._id,
                ciReferenceCode: currentVerifyLoan?.ciReferenceCode ?? null,
                faceTemplate, photoKey, livenessScore, reason,
            });
            if (!res?.success) {
                toast.error(res?.message || 'Face re-enrollment failed.');
                if (res?.code === 'ALREADY_MATCHES') setFaceVerifyKey(k => k + 1); // back to a fresh verify
                return; // don't advance the queue
            }
            toast.success(`Reference face re-enrolled for ${getClientName(currentVerifyLoan)} (v${res.version}).`);
            setRecapturedClients(prev => ({ ...prev, [cid]: res.version }));
        } catch {
            toast.error('Failed to save re-enrollment. Please try again.');
            return;
        }
        setFaceMatchScores(prev => ({ ...prev, [cid]: null }));
        setVerifyIndex(i => i + 1);
        setFaceVerifyKey(k => k + 1);
    };

    // Admin override: recorded server-side (with a reason) BEFORE the queue advances
    const confirmOverride = async () => {
        const cid = getClientId(currentVerifyLoan);
        if (!cid || overrideBusy) return;
        setOverrideBusy(true);
        try {
            const res = await fetchWrapper.post(getApiBaseUrl() + 'face-verify-attempts/override', {
                clientId: cid,
                loanId: currentVerifyLoan?._id,
                ciReferenceCode: currentVerifyLoan?.ciReferenceCode ?? null,
                reason: overrideReason.trim(),
            });
            if (!res?.success) {
                toast.error(res?.message || 'The override was not recorded.');
                return;
            }
        } catch {
            toast.error('The override was not recorded. Please try again.');
            return;
        } finally {
            setOverrideBusy(false);
        }
        setOverrideAsk(false);
        setOverrideReason('');
        handleClientSkipped();
    };

    // ── Confirm ──────────────────────────────────────────────────────────
    const handleConfirm = async () => {
        if (!photoFile)  { toast.error('Please take a disbursement photo.'); return; }
        if (!approverId) { toast.error('Please select an approving officer.'); return; }
        if (!statusLoaded) { toast.error('Still checking client verification status, please wait.'); return; }
        if (biometricRequired && !biometricVerified) {
            toast.error('Please complete biometric verification before approving.');
            return;
        }
        if (requireClientBiometric && !clientFaceDone) {
            toast.error(isPhotoMode
                ? 'Please save a photo for every client before approving.'
                : 'Please complete face verification for all clients before approving.');
            return;
        }
        setConfirming(true);
        setUploading(true);
        try {
            const key = await uploadPhoto(photoFile);
            setPhotoKey(key);
            setUploading(false);

            const skippedClientIds = Object.entries(clientStatusMap)
                .filter(([, v]) => v.reason === 'legacy_flow')
                .map(([cid]) => cid);

            await onConfirm(key, approverId, skippedClientIds);
        } catch (err) {
            setUploading(false);
            toast.error(err.message || 'Failed to upload photo.');
        } finally {
            setConfirming(false);
        }
    };

    if (!show) return null;

    const loanCount  = loans.length;
    const canConfirm = photoFile && approverId && statusLoaded &&
        (!biometricRequired || biometricVerified) &&
        (!requireClientBiometric || clientFaceDone) &&
        !uploading && !confirming;

    const stepDone = (cond) => cond
        ? 'bg-green-500 text-white'
        : 'bg-gray-200 text-gray-500';

    // Step numbering — dynamic based on whether biometric step shows
    const clientFaceStep = requireStaffBiometric ? 4 : 3;

    const skippedEntries = Object.entries(clientStatusMap).filter(([, v]) => v.reason === 'legacy_flow');
    const verifiedCount = verifyIndex; // number already processed (verified or skipped-via-face-step)

    return (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black bg-opacity-60 p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">

                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 sticky top-0 bg-white z-10">
                    <div>
                        <h2 className="text-base font-semibold text-gray-900">LDF Disbursement Confirmation</h2>
                        <p className="text-xs text-gray-400 mt-0.5">
                            {loanCount} loan{loanCount !== 1 ? 's' : ''} selected for release
                        </p>
                    </div>
                    <button type="button" onClick={onCancel} disabled={uploading || confirming}
                        className="p-1.5 rounded-lg hover:bg-gray-100 transition-colors">
                        <XMarkIcon className="w-5 h-5 text-gray-400" />
                    </button>
                </div>

                <div className="px-6 py-5 space-y-5">

                    {/* Loan summary */}
                    <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 max-h-28 overflow-y-auto">
                        {loans.map(l => (
                            <div key={l._id} className="flex items-center justify-between py-1">
                                <span className="text-xs font-medium text-blue-800">{getClientName(l)}</span>
                                <span className="text-xs text-blue-500 font-mono">{l.pnNumber}</span>
                            </div>
                        ))}
                    </div>

                    {/* ── Application & investigation documents (read-only review) ─ */}
                    <LafCiGallery loans={loans} />

                    {/* ── Step 1: Disbursement Photo ──────────────────────── */}
                    <div>
                        <div className="flex items-center gap-2 mb-2">
                            <div className={`w-5 h-5 rounded-full flex items-center
                                justify-center text-xs font-bold ${stepDone(photoFile)}`}>
                                {photoFile ? '✓' : '1'}
                            </div>
                            <p className="text-sm font-semibold text-gray-700">
                                Disbursement Photo <span className="text-red-500">*</span>
                            </p>
                        </div>
                        <p className="text-xs text-gray-400 mb-3 ml-7">
                            Take a photo of the client(s) receiving the release money.
                        </p>
                        <div className="ml-7">
                            <PhotoCapture
                                onFileReady={(file) => {
                                    if (!file) {
                                        setPhoto(null);
                                        setPhotoFile(null);
                                        setPhotoKey(null);
                                        return;
                                    }
                                    setPhoto(URL.createObjectURL(file));
                                    setPhotoFile(file);
                                    setPhotoKey(null);
                                }}
                                label={isPhotoMode ? "Take or upload disbursement photo" : "Take disbursement photo"}
                                maxMB={5}
                                facingMode="environment"
                                allowUpload={isPhotoMode}
                                enforceCamera={!isPhotoMode}
                                preview={photo}
                            />
                            {uploading && (
                                <div className="flex items-center gap-2 mt-2 text-xs text-gray-400">
                                    <Spinner /> Uploading...
                                </div>
                            )}
                            {photoKey && !uploading && (
                                <p className="text-xs text-green-600 mt-1 flex items-center gap-1">
                                    <CheckCircleIcon className="w-3.5 h-3.5" />
                                    Photo uploaded
                                </p>
                            )}
                        </div>
                    </div>

                    {/* ── Step 2: Approving Officer ───────────────────────── */}
                    <div>
                        <div className="flex items-center gap-2 mb-2">
                            <div className={`w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold ${stepDone(approverId)}`}>
                                {approverId ? '✓' : '2'}
                            </div>
                            <p className="text-sm font-semibold text-gray-700">
                                Approving Officer <span className="text-red-500">*</span>
                            </p>
                        </div>
                        {approversLoading ? (
                            <div className="ml-7"><Spinner /></div>
                        ) : (
                            <div className="ml-7 space-y-2">
                                {approverList.map(u => (
                                    <button key={u._id} type="button"
                                        onClick={() => handleApproverSelect(u._id)}
                                        className={`w-full text-left px-3 py-2.5 rounded-xl border
                                            text-sm transition-colors ${
                                            approverId === u._id
                                                ? 'border-blue-500 bg-blue-50 text-blue-800'
                                                : 'border-gray-200 hover:border-blue-300'
                                        }`}>
                                        {u.label}
                                        {approverId === u._id && (
                                            <span className={`ml-2 text-xs font-medium ${
                                                u.hasBiometric ? 'text-green-600' : 'text-amber-600'
                                            }`}>
                                                {u.hasBiometric ? '· Biometric registered' : '· No biometric'}
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* ── Step 3: Staff Biometric ──────────────────────────── */}
                    {requireStaffBiometric && approverId && (
                        <div>
                            <div className="flex items-center gap-2 mb-2">
                                <div className={`w-5 h-5 rounded-full flex items-center justify-center
                                    text-xs font-bold ${stepDone(biometricVerified || !biometricRequired)}`}>
                                    {(biometricVerified || !biometricRequired) ? '✓' : '3'}
                                </div>
                                <p className="text-sm font-semibold text-gray-700">
                                    Your Identity Verification
                                </p>
                            </div>
                            <div className="ml-7">
                                {biometricVerified ? (
                                    <div className="flex items-center gap-2 text-green-700 text-sm">
                                        <CheckCircleIcon className="w-4 h-4" />
                                        Identity verified
                                    </div>
                                ) : biometricRequired ? (
                                    <button type="button" onClick={handleBiometricScan}
                                        disabled={biometricLoading || !approverId}
                                        className="flex items-center gap-2 px-4 py-2.5 bg-gray-800
                                            text-white text-sm font-medium rounded-xl hover:bg-gray-900
                                            disabled:opacity-50 transition-colors">
                                        <Fingerprint className="w-4 h-4" />
                                        {biometricLoading ? 'Scanning…' : 'Scan Your Fingerprint / Face ID'}
                                    </button>
                                ) : selectedApprover?.hasBiometric === false ? (
                                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
                                        <p className="text-xs font-semibold text-amber-800 mb-1">
                                            No biometric registered
                                        </p>
                                        <p className="text-xs text-amber-700 mb-2">
                                            You have not registered a biometric (fingerprint or Face ID)
                                            on this account. You can proceed without it, but we recommend
                                            registering your biometric in{' '}
                                            <strong>Settings → My Profile → Biometric</strong> for stronger
                                            identity verification at disbursement.
                                        </p>
                                        <div className="flex items-center gap-1.5 text-xs text-amber-600">
                                            <CheckCircleIcon className="w-3.5 h-3.5" />
                                            Proceeding without biometric — recorded in audit log.
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    )}

                    {/* ── Step 4 (offline mode): Client Photo replaces face verification ─ */}
                    {requireClientBiometric && isPhotoMode && (
                        <div>
                            <div className="flex items-center gap-2 mb-3">
                                <div className={`w-5 h-5 rounded-full flex items-center justify-center
                                    text-xs font-bold ${stepDone(clientFaceDone)}`}>
                                    {clientFaceDone ? '✓' : clientFaceStep}
                                </div>
                                <p className="text-sm font-semibold text-gray-700">
                                    Client Photo <span className="text-xs font-normal text-amber-600">(offline mode)</span>
                                </p>
                            </div>

                            <div className="ml-7 space-y-3">
                                {!statusLoaded ? (
                                    <div className="flex items-center gap-2 text-xs text-gray-400">
                                        <Spinner /> Checking client requirements…
                                    </div>
                                ) : (
                                    <>
                                        <p className="text-[11px] text-amber-700 leading-snug">
                                            This branch is in offline mode: real-time face verification is skipped.
                                            Save a photo of each client instead. It is recorded in the audit log.
                                        </p>

                                        <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 overflow-hidden">
                                            {loans.map((l, idx) => {
                                                const cid = getClientId(l);
                                                const isSkipped = clientStatusMap[cid]?.reason === 'legacy_flow';
                                                const isSaved   = !!clientPhotoKeys[cid];
                                                const isCurrent = !!currentPhotoLoan && getClientId(currentPhotoLoan) === cid;
                                                return (
                                                    <div key={l._id || idx} className={isCurrent ? 'bg-blue-50' : 'bg-white'}>
                                                        <div className="flex items-center justify-between px-3 py-2 text-xs">
                                                            <span className="font-medium text-gray-700">{getClientName(l)}</span>
                                                            {isSkipped ? (
                                                                <span className="flex items-center gap-1 text-amber-600 font-medium">
                                                                    <ExclamationTriangleIcon className="w-3.5 h-3.5" />
                                                                    Skipped — legacy client, no new-flow record
                                                                </span>
                                                            ) : isSaved ? (
                                                                <span className="flex items-center gap-1 text-green-600 font-medium">
                                                                    <CheckCircleIcon className="w-3.5 h-3.5" />
                                                                    Photo saved
                                                                </span>
                                                            ) : isCurrent ? (
                                                                <span className="text-blue-600 font-medium">In progress</span>
                                                            ) : (
                                                                <span className="text-gray-400">Pending</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {currentPhotoLoan && (
                                            <DisbursementClientPhotoStep
                                                key={getClientId(currentPhotoLoan)}
                                                loan={currentPhotoLoan}
                                                clientId={getClientId(currentPhotoLoan)}
                                                clientName={getClientName(currentPhotoLoan)}
                                                onSaved={(key) => handleClientPhotoSaved(getClientId(currentPhotoLoan), key)}
                                            />
                                        )}

                                        {clientFaceDone && verificationQueue.length > 0 && (
                                            <div className="flex items-center gap-2 text-green-700 text-sm">
                                                <CheckCircleIcon className="w-4 h-4" />
                                                All client photos saved
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── Step 4: Client Face Verification (per-client queue) ─ */}
                    {requireClientBiometric && !isPhotoMode && (
                        <div>
                            <div className="flex items-center gap-2 mb-3">
                                <div className={`w-5 h-5 rounded-full flex items-center justify-center
                                    text-xs font-bold ${stepDone(clientFaceDone)}`}>
                                    {clientFaceDone ? '✓' : clientFaceStep}
                                </div>
                                <p className="text-sm font-semibold text-gray-700">
                                    Client Face Verification
                                </p>
                            </div>

                            <div className="ml-7 space-y-3">
                                {!statusLoaded ? (
                                    <div className="flex items-center gap-2 text-xs text-gray-400">
                                        <Spinner /> Checking client verification requirements…
                                    </div>
                                ) : (
                                    <>
                                        {/* Full client checklist — shows verified / skipped / pending for every loan */}
                                        <div className="border border-gray-100 rounded-xl divide-y divide-gray-100 overflow-hidden">
                                            {loans.map((l, idx) => {
                                                const cid = getClientId(l);
                                                const status = clientStatusMap[cid];
                                                const isSkipped = status?.reason === 'legacy_flow';
                                                const queuePos = verificationQueue.findIndex(q => getClientId(q) === cid);
                                                const isDone = !isSkipped && queuePos > -1 && queuePos < verifyIndex;
                                                const isCurrent = !isSkipped && queuePos === verifyIndex;
                                                const isPending = !isSkipped && queuePos > verifyIndex;

                                                return (
                                                    <div key={l._id || idx} className={isCurrent ? 'bg-blue-50' : 'bg-white'}>
                                                        <div className="flex items-center justify-between px-3 py-2 text-xs">
                                                            <span className="font-medium text-gray-700">{getClientName(l)}</span>
                                                            {isSkipped ? (
                                                                <span className="flex items-center gap-1 text-amber-600 font-medium">
                                                                    <ExclamationTriangleIcon className="w-3.5 h-3.5" />
                                                                    Skipped — legacy client, no new-flow record
                                                                </span>
                                                            ) : isDone ? (
                                                                <span className="flex items-center gap-1 text-green-600 font-medium">
                                                                    <CheckCircleIcon className="w-3.5 h-3.5" />
                                                                    {recapturedClients[cid] ? `Face re-enrolled (v${recapturedClients[cid]})` : 'Verified'}
                                                                </span>
                                                            ) : isCurrent ? (
                                                                <span className="text-blue-600 font-medium">In progress</span>
                                                            ) : isPending ? (
                                                                <span className="text-gray-400">Pending</span>
                                                            ) : null}
                                                        </div>
                                                        {/* Regardless of matched/mismatched outcome, once this client's
                                                            attempt is logged, show what was captured at application vs.
                                                            at verification — same comparison as the Face Verification
                                                            Attempt Log page. */}
                                                        {isDone && (
                                                            <div className="px-3 pb-2">
                                                                <FaceVerifyComparisonPanel
                                                                    clientId={cid}
                                                                    loanId={l?._id}
                                                                    clientName={getClientName(l)}
                                                                />
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>

                                        {skippedEntries.length > 0 && (
                                            <p className="text-[11px] text-amber-600 leading-snug">
                                                {skippedEntries.length} client{skippedEntries.length !== 1 ? 's' : ''} skipped
                                                because this branch is on the new client flow (v2) but their record
                                                predates it — there is no promoted LAF application to verify against.
                                                This will be shown in the approval confirmation.
                                            </p>
                                        )}

                                        {/* Active verification widget for current client in queue */}
                                        {!clientFaceDone && currentVerifyLoan && (
                                            <div className="pt-1">
                                                <p className="text-xs text-gray-400 mb-2">
                                                    Verifying: <span className="font-medium text-gray-600">{getClientName(currentVerifyLoan)}</span>
                                                </p>
                                                {overrideAsk ? (
                                                    <div className="p-4 bg-red-50 border border-red-200 rounded-xl space-y-3">
                                                        <p className="text-sm font-semibold text-red-800">Override face verification</p>
                                                        <p className="text-xs text-red-700 leading-relaxed">
                                                            This lets the loan proceed without a confirmed face match. It is recorded on the
                                                            client's history with your name and this reason.
                                                        </p>
                                                        <textarea
                                                            value={overrideReason}
                                                            onChange={(e) => setOverrideReason(e.target.value)}
                                                            rows={3}
                                                            placeholder="Why is verification being overridden? (required)"
                                                            className="w-full border border-red-300 rounded-lg text-sm px-3 py-2
                                                                focus:outline-none focus:ring-2 focus:ring-red-400 bg-white"
                                                        />
                                                        <p className="text-[11px] text-red-600">
                                                            {overrideReason.trim().length}/{MIN_RECAPTURE_REASON_LENGTH} characters minimum
                                                        </p>
                                                        <div className="flex gap-2">
                                                            <button type="button" disabled={overrideBusy}
                                                                onClick={() => { setOverrideAsk(false); setOverrideReason(''); }}
                                                                className="flex-1 py-2 border border-gray-300 text-gray-600 text-sm rounded-xl hover:bg-gray-50">
                                                                Back
                                                            </button>
                                                            <button type="button" onClick={confirmOverride}
                                                                disabled={overrideBusy || overrideReason.trim().length < MIN_RECAPTURE_REASON_LENGTH}
                                                                className="flex-1 py-2 bg-red-600 text-white text-sm font-semibold rounded-xl
                                                                    hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed">
                                                                {overrideBusy ? 'Recording…' : 'Confirm Override'}
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <FaceVerifyStep
                                                        key={`${getClientId(currentVerifyLoan)}-${faceVerifyKey}`}
                                                        faceTemplate={clientStatusMap[getClientId(currentVerifyLoan)]?.faceTemplate}
                                                        clientId={getClientId(currentVerifyLoan)}
                                                        loanId={currentVerifyLoan?._id}
                                                        branchId={currentBranch?._id}
                                                        ciReferenceCode={currentVerifyLoan?.ciReferenceCode}
                                                        onVerified={handleClientVerified}
                                                        onEnroll={handleClientEnrolled}
                                                        onSkip={() => setOverrideAsk(true)}
                                                        onRetry={() => setFaceVerifyKey(k => k + 1)}
                                                        onMismatch={handleClientMismatch}
                                                        onRecapture={faceRecaptureEnabled ? handleClientRecaptured : undefined}
                                                        mismatchCount={mismatchCounts[getClientId(currentVerifyLoan)] || 0}
                                                        canRecapture={canApproveFaceRecapture(currentUser)}
                                                        canSkip={isSystemAdmin(currentUser)}
                                                    />
                                                )}
                                            </div>
                                        )}

                                        {clientFaceDone && verificationQueue.length > 0 && (
                                            <div className="flex items-center gap-2 text-green-700 text-sm">
                                                <CheckCircleIcon className="w-4 h-4" />
                                                All required clients confirmed ({verifiedCount}/{verificationQueue.length})
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── Confirm button ──────────────────────────────────── */}
                    <div className="pt-2 border-t border-gray-100 flex gap-3">
                        <ButtonOutline label="Cancel" type="button" className="p-2 flex-1"
                            onClick={onCancel} disabled={confirming || uploading} />
                        <ButtonSolid
                            label={confirming ? 'Processing…' : 'Confirm & Approve'}
                            type="button"
                            className={`p-2 flex-1 ${!canConfirm
                                ? '!bg-gray-300 !text-gray-500 cursor-not-allowed' : ''}`}
                            onClick={handleConfirm}
                            disabled={!canConfirm}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
};

export default DisbursementPhotoModal;