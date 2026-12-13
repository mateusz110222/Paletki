import {expandPalletRange} from '@backend/shared/validation';
import {ADMIN_SORT_STORAGE_KEY, parseTableSort, readPreference, savePreference, type TableSort} from '../lib/tablePreferences';
import {postBroadcastMessage, subscribeBroadcast} from '../lib/broadcastSync';
import {refreshPalletData} from '../lib/queryCache';
import {useToast} from '../components/ToastProvider';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {getErrorMessage} from '../lib/errors';
import {asPallet} from '../lib/api';
import {type AuditLog, Pallet, PalletModel, PalletStatus, PalletMachine, Project} from '@backend/shared/types';
import {useTranslation} from '../i18n/LanguageContext.tsx';
import {useAuth} from "../auth/AuthContext.tsx";
import {keepPreviousData, useQuery, useQueryClient} from '@tanstack/react-query';
interface UseAdminPanelProps {
    projects: Project[];
    models: PalletModel[];
}

type AddMode = 'single' | 'range';

export const useAdminPanel = ({
                                  projects,
                                  models,
                              }: UseAdminPanelProps) => {
    const notify = useToast();
    const {t, language} = useTranslation();
    const {apiClient, user} = useAuth();
    const storageKey = 'admin.page.' + user?.username;
    const search = typeof window === 'undefined' ? '' : window.location.search;
    const [savedPage] = useState(() => {
        try {
            const saved = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
            return {page: saved.search === search && Number.isSafeInteger(saved.page) && saved.page > 0 ? Number(saved.page) : 1,
                size: [25,50,100,200].includes(saved.size) ? Number(saved.size) : 50};
        } catch { return {page:1, size:50}; }
    });
    const queryClient = useQueryClient();

    const initial = new URLSearchParams(search);
    const [searchTerm, setSearchTerm] = useState(initial.get('searchTerm') || '');
    const [selectedProject, setSelectedProject] = useState(initial.get('project') || 'ALL');
    const [selectedModel, setSelectedModel] = useState(initial.get('model') || 'ALL');
    const [selectedStatus, setSelectedStatus] = useState(initial.get('status') || 'ALL');
    const [selectedMachine, setSelectedMachine] = useState(initial.get('machine') || 'ALL');
    const [selectedFis, setSelectedFis] = useState(initial.get('fis') || 'ALL');

    // Modals state
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [isBlockOpen, setIsBlockOpen] = useState(false);
    const [isEditOpen, setIsEditOpen] = useState(false);
    const [selectedPalletForBlock, setSelectedPalletForBlock] = useState<Pallet | null>(null);
    const [selectedPalletForEdit, setSelectedPalletForEdit] = useState<Pallet | null>(null);
    const [selectedPalletForUnblock, setSelectedPalletForUnblock] = useState<Pallet | null>(null);
    const [unblockComment, setUnblockComment] = useState('');
    const [unblockError, setUnblockError] = useState('');
    const unblockRunningRef = useRef(false);
    const [selectedPalletForDelete, setSelectedPalletForDelete] = useState<Pallet | null>(null);

    // Form inputs state
    const [blockReason, setBlockReason] = useState('');
    const [newId, setNewId] = useState('');
    const [newLastId, setNewLastId] = useState('');
    const [addMode, setAddMode] = useState<AddMode>('single');
    const [newModel, setNewModel] = useState('');
    const [newProject, setNewProject] = useState('');
    const [newMaxCycles, setNewMaxCycles] = useState('200');
    const [cycleSteppingEnabled, setCycleSteppingEnabled] = useState(false);
    const [cycleStepEvery, setCycleStepEvery] = useState('10');
    const [cycleStepAmount, setCycleStepAmount] = useState('10');
    const [newNests, setNewNests] = useState('1');
    const [newMachine, setNewMachine] = useState<PalletMachine | ''>('');
    const [newFis, setNewFis] = useState('1');

    // Edit Form inputs state
    const [editMachine, setEditMachine] = useState<PalletMachine>('WSM');
    const [editFis, setEditFis] = useState('1');
    const [editNests, setEditNests] = useState('1');
    const [editMaxCycles, setEditMaxCycles] = useState('200');
    const [editStatus, setEditStatus] = useState<PalletStatus>('Active');
    const [editBlockReason, setEditBlockReason] = useState('');
    const [editUnblockComment, setEditUnblockComment] = useState('');

    // Error & Status handling
    const [validationError, setValidationError] = useState('');
    const [blockError, setBlockError] = useState('');
    const [editError, setEditError] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isExporting, setIsExporting] = useState(false);
    const exportRunningRef = useRef(false);

    const [sort, setSort] = useState(() => parseTableSort(readPreference(ADMIN_SORT_STORAGE_KEY)));
    useEffect(() => {
        return subscribeBroadcast((message) => {
            if (message.type === 'table:preferences' && message.sort) {
                setSort(prev => (prev.key === message.sort!.key && prev.direction === message.sort!.direction ? prev : message.sort!));
            }
        });
    }, []);
    const updateSort = (value: TableSort) => {
        setSort(value);
        savePreference(ADMIN_SORT_STORAGE_KEY, value);
        postBroadcastMessage({type: 'table:preferences', sort: value});
        setCurrentPage(1);
    };
    const [pageSize, setPageSize] = useState(savedPage.size);
    const [lastEdited, setLastEdited] = useState('');
    const [currentPage, setCurrentPage] = useState(savedPage.page);
    const previousSearch = useRef(search);
    useEffect(() => {
        if (previousSearch.current !== search) {
            previousSearch.current = search;
            setCurrentPage(1);
            return;
        }
        try { sessionStorage.setItem(storageKey, JSON.stringify({page:currentPage, size:pageSize, search})); } catch { /* optional */ }
    },[currentPage,pageSize,search,storageKey]);

    const updatePageSize = useCallback((size: number) => {
        setPageSize(size);
        setCurrentPage(1);
    }, []);

    const pageQuery = useQuery({
        queryKey: ['pallets', 'admin-page', language, currentPage, pageSize, searchTerm.trim(), selectedProject, selectedModel, selectedStatus, selectedMachine, selectedFis, sort.key, sort.direction],
        queryFn: async () => {
            const response = await apiClient.pallet.GetAllPallets({
                limit: pageSize,
                offset: (currentPage - 1) * pageSize,
                query: searchTerm.trim() || undefined,
                project: selectedProject !== 'ALL' ? selectedProject : undefined,
                model: selectedModel !== 'ALL' ? selectedModel : undefined,
                status: selectedStatus !== 'ALL' ? selectedStatus : undefined,
                machine: selectedMachine !== 'ALL' ? selectedMachine : undefined,
                fis: selectedFis === '1' || selectedFis === '2' ? Number(selectedFis) : undefined,
                sort_by: sort.key,
                sort_dir: sort.direction,
                acceptLanguage: language,
            });
            return {
                pallets: response.pallets.map(asPallet),
                totalCount: response.total_count ?? response.pallets.length,
                summary: response.summary,
            };
        },
        placeholderData: keepPreviousData,
        refetchInterval: 100_000,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    });

    const paginatedPallets = useMemo(() => pageQuery.data?.pallets ?? [], [pageQuery.data]);
    const totalFilteredPallets = pageQuery.data?.totalCount ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalFilteredPallets / pageSize));
    const safeCurrentPage = Math.min(currentPage, totalPages);

    useEffect(() => {
        if (pageQuery.data && currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [pageQuery.data, currentPage, totalPages]);

    const availableModels = useMemo(() => {
        const relevantModels = selectedProject === 'ALL'
            ? models
            : models.filter((model) => model.project === selectedProject);
        return Array.from(new Set(relevantModels.map((model) => model.name).filter(Boolean))).sort((a, b) =>
            a.localeCompare(b),
        );
    }, [models, selectedProject]);

    const newPalletModels = useMemo(() => models
        .filter((model) => model.project === newProject)
        .map((model) => model.name)
        .sort((left, right) => left.localeCompare(right)), [models, newProject]);

    const rangeCyclePreview = useMemo(() => {
        if (addMode !== 'range' || !cycleSteppingEnabled) return null;
        const ids = expandPalletRange(newId.trim().toUpperCase(), newLastId.trim().toUpperCase());
        const base = Number(newMaxCycles);
        const every = Number(cycleStepEvery);
        const amount = Number(cycleStepAmount);
        if (!ids || !Number.isSafeInteger(base) || !Number.isSafeInteger(every) ||
            !Number.isSafeInteger(amount) || base <= 0 || every <= 0 || amount <= 0) return null;
        return {
            palletCount: ids.length,
            firstGroupEnd: ids[Math.min(every, ids.length) - 1],
            firstLimit: base,
            lastLimit: base - Math.floor((ids.length - 1) / every) * amount,
        };
    }, [addMode, cycleSteppingEnabled, cycleStepAmount, cycleStepEvery, newId, newLastId, newMaxCycles]);

    const totalPallets = pageQuery.data?.summary?.total ?? 0;
    const availableStock = pageQuery.data?.summary?.active ?? 0;
    const blockedOrMaint = pageQuery.data?.summary?.blocked_or_maintenance ?? 0;
    const availablePalletsPercentage = Math.min(100, Math.round((availableStock / totalPallets) * 100)) || 0;

    const fetchPallets = async () => {
        try {
            await refreshPalletData(queryClient);
        } catch (error) {
            console.error("Failed to fetch pallets:", error);
            notify(`${t('error_fetching_pallets_title')}: ${getErrorMessage(error, t('error_connecting_to_encore'))}`, 'error');
        }
    };

    const resetAddPalletForm = () => {
        setNewId('');
        setNewLastId('');
        setAddMode('single');
        setNewProject('');
        setNewModel('');
        setNewMaxCycles('200');
        setCycleSteppingEnabled(false);
        setCycleStepEvery('10');
        setCycleStepAmount('10');
        setNewNests('1');
        setNewFis('1');
        setNewMachine('');
        setValidationError('');
    };

    const handleOpenAddPallet = () => {
        resetAddPalletForm();
        setIsAddOpen(true);
    };

    const handleCopyPallet = (pallet: Pallet) => {
        setNewId('');
        setNewLastId('');
        setAddMode('single');
        setNewProject(pallet.project);
        setNewModel(pallet.model);
        setNewMaxCycles(String(pallet.max_cycles));
        setCycleSteppingEnabled(false);
        setCycleStepEvery('10');
        setCycleStepAmount('10');
        setNewNests(String(pallet.nests));
        setNewFis(String(pallet.fis));
        setNewMachine(pallet.machine);
        setValidationError('');
        setIsAddOpen(true);
    };

    const handleAddPallet = async (e: React.SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        setValidationError('');

        const palletId = newId.trim().toUpperCase();
        const lastPalletId = newLastId.trim().toUpperCase();
        const rangeIds = addMode === 'range' ? expandPalletRange(palletId, lastPalletId) : [palletId];

        if (!palletId) {
            setValidationError(t('validation_error_pallet_id'));
            return;
        }
        if (!rangeIds) {
            setValidationError(t('pallet_range_invalid'));
            return;
        }
        const existingIds = new Set(paginatedPallets.map((pallet) => pallet.pallet_id.toUpperCase()));
        if (rangeIds.some((id) => existingIds.has(id))) {
            setValidationError(t('pallet_exists'));
            return;
        }
        if (!newProject) {
            setValidationError(t('project_required'));
            return;
        }
        if (!newModel || !newPalletModels.includes(newModel)) {
            setValidationError(t('model_required'));
            return;
        }
        if (!newMachine) { setValidationError(t('machine_invalid')); return; }
        if (!newFis || parseInt(newFis) <= 0) {
            setValidationError(t('fis_invalid'));
            return;
        }
        const stepEvery = Number(cycleStepEvery);
        const stepAmount = Number(cycleStepAmount);
        if (addMode === 'range' && cycleSteppingEnabled) {
            const lastMaxCycles = Number(newMaxCycles) - Math.floor((rangeIds.length - 1) / stepEvery) * stepAmount;
            if (!Number.isSafeInteger(stepEvery) || !Number.isSafeInteger(stepAmount) ||
                stepEvery <= 0 || stepAmount <= 0 || !Number.isSafeInteger(lastMaxCycles) || lastMaxCycles <= 0 || lastMaxCycles > 1_000_000) {
                setValidationError(t('cycle_step_invalid'));
                return;
            }
        }

        try {
            setIsSubmitting(true);

            const fisValue = Number(newFis);
            if (fisValue !== 1 && fisValue !== 2) {
                setValidationError(t('fis_invalid'));
                return;
            }
            const fis: 1 | 2 = fisValue;
            const details = {
                machine: newMachine,
                project: newProject,
                model: newModel,
                max_cycles: parseInt(newMaxCycles) || 200,
                nests: parseInt(newNests) || 1,
                fis,
                status: "Active" as const,
                acceptLanguage: language,
            };
            if (addMode === 'range') {
                await apiClient.pallet.AddPalletRange({
                    ...details,
                    first_pallet_id: palletId,
                    last_pallet_id: lastPalletId,
                    ...(cycleSteppingEnabled ? {
                        cycle_step_every: stepEvery,
                        cycle_step_amount: stepAmount,
                    } : {}),
                });
            } else {
                await apiClient.pallet.AddPallet({...details, pallet_id: palletId});
            }

            await fetchPallets();
            resetAddPalletForm();
            notify(language === 'pl' ? 'Operacja zakończona pomyślnie.' : 'Operation completed successfully.');
            setIsAddOpen(false);
        } catch (error) {
            console.error('Error adding pallet:', error);
            setValidationError(getErrorMessage(error, t('error_connecting_to_encore')));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleBlockClick = (pallet: Pallet) => {
        setSelectedPalletForBlock(pallet);
        setBlockReason('');
        setBlockError('');
        setIsBlockOpen(true);
    };

    const handleConfirmBlock = async (e: React.SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!selectedPalletForBlock) return;

        if (!blockReason.trim()) {
            setBlockError(t('block_reason_required'));
            return;
        }

        try {
            setIsSubmitting(true);
            setBlockError('');

            await apiClient.pallet.BlockPallet({
                pallet_id: selectedPalletForBlock.pallet_id,
                block_reason: blockReason.trim(),
                acceptLanguage: language,
            });

            await fetchPallets();
            setIsBlockOpen(false);
            notify(language === 'pl' ? 'Operacja zakończona pomyślnie.' : 'Operation completed successfully.');
            setSelectedPalletForBlock(null);
            setBlockReason("");
        } catch (err) {
            console.error('Error blocking pallet:', err);
            setBlockError(getErrorMessage(err, t('error_connecting_to_encore')));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUnblock = (pallet: Pallet) => {
        setUnblockComment('');
        setUnblockError('');
        setSelectedPalletForUnblock(pallet);
    };
    const closeUnblock = () => {
        if (!unblockRunningRef.current) setSelectedPalletForUnblock(null);
    };
    const handleConfirmUnblock = async () => {
        if (!selectedPalletForUnblock || unblockRunningRef.current) return;
        if (!unblockComment.trim()) { setUnblockError(t('unblock_comment_required')); return; }
        unblockRunningRef.current = true;
        setIsSubmitting(true);
        setUnblockError('');
        try {
            await apiClient.pallet.UnblockPallet({comment: unblockComment.trim(), pallet_id: selectedPalletForUnblock.pallet_id, acceptLanguage: language});
            setSelectedPalletForUnblock(null);
            notify(language === 'pl' ? 'Paleta została odblokowana.' : 'Pallet unblocked.');
            await fetchPallets();
        } catch (error) {
            setUnblockError(getErrorMessage(error, t('error_connecting_to_encore')));
        } finally {
            unblockRunningRef.current = false;
            setIsSubmitting(false);
        }
    };

    const handleConfirmDeletePallet = async () => {
        if (!selectedPalletForDelete) return;
        const palletId = selectedPalletForDelete.pallet_id;

        try {
            setIsSubmitting(true);
            await apiClient.pallet.DeletePallet(palletId, {acceptLanguage: language});

            await fetchPallets();
            setSelectedPalletForDelete(null);
            notify(language === 'pl' ? 'Operacja zakończona pomyślnie.' : 'Operation completed successfully.');
        } catch (err) {
            console.error('Error deleting pallet:', err);
            notify(`${t('error_deleting_pallet_title')}: ${getErrorMessage(err, t('error_connecting_to_encore'))}`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleRefreshPallets = async () => {
        setIsRefreshing(true);
        await fetchPallets();
        setTimeout(() => setIsRefreshing(false), 400);
    };

    const handleOpenEditModal = (pallet: Pallet) => {
        setSelectedPalletForEdit(pallet);
        setEditFis(String(pallet.fis ?? 1));
        setEditMachine(pallet.machine);
        setEditNests(String(pallet.nests ?? 1));
        setEditMaxCycles(String(pallet.max_cycles ?? 200));
        setEditStatus(pallet.status || 'Active');
        setEditBlockReason(pallet.block_reason || '');
        setEditUnblockComment('');
        setEditError('');
        setIsEditOpen(true);
    };

    const handleUpdatePallet = async (e: React.SyntheticEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!selectedPalletForEdit) return;

        const fisVal = parseInt(editFis);
        const nestsVal = parseInt(editNests);
        const maxCyclesVal = parseInt(editMaxCycles);

        if (isNaN(fisVal) || fisVal <= 0) {
            setEditError(t('fis_invalid'));
            return;
        }
        if (isNaN(nestsVal) || nestsVal <= 0) {
            setEditError(t('validation_required_fields'));
            return;
        }
        if (isNaN(maxCyclesVal) || maxCyclesVal <= 0) {
            setEditError(t('validation_required_fields'));
            return;
        }
        if (selectedPalletForEdit.status === 'Blocked' && editStatus !== 'Blocked' && !editUnblockComment.trim()) { setEditError(t('unblock_comment_required')); return; }
        if (editStatus === 'Blocked' && !editBlockReason.trim()) {
            setEditError(t('block_reason_required'));
            return;
        }

        try {
            setIsSubmitting(true);
            setEditError('');

            if (fisVal !== 1 && fisVal !== 2) {
                setEditError(t('fis_invalid'));
                return;
            }
            await apiClient.pallet.UpdatePallet(selectedPalletForEdit.pallet_id, {
                expected_updated_at: selectedPalletForEdit.updated_at,
                machine: editMachine,
                fis: fisVal,
                nests: nestsVal,
                max_cycles: maxCyclesVal,
                status: editStatus,
                block_reason: editStatus === 'Blocked' ? editBlockReason.trim() : selectedPalletForEdit.status === 'Blocked' ? editUnblockComment.trim() : null,
                acceptLanguage: language,
            });

            await fetchPallets();
            setLastEdited(selectedPalletForEdit.pallet_id);
            setIsEditOpen(false);
            notify(language === 'pl' ? 'Operacja zakończona pomyślnie.' : 'Operation completed successfully.');
            setSelectedPalletForEdit(null);
        } catch (err) {
            console.error('Error updating pallet:', err);
            setEditError(getErrorMessage(err, t('error_connecting_to_encore')));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleExportAuditTrail = async () => {
        if (exportRunningRef.current) return;
        exportRunningRef.current = true;
        setIsExporting(true);
        try {
            const history: AuditLog[] = [];
            let beforeId: number | undefined;
            do {
                const page = await apiClient.pallet.GetAllPalletHistory({
                    limit: 500,
                    before_id: beforeId,
                    acceptLanguage: language,
                });
                history.push(...page.history);
                beforeId = page.next_cursor;
            } while (beforeId !== undefined);

            const {createAuditWorkbook} = await import('../lib/reportWorkbook');
            const statusLabels: Record<AuditLog['previous_status'] | AuditLog['new_status'], string> = {
                Active: t('status_active'),
                Washing_Required: t('status_washing_required'),
                Damaged: t('status_damaged'),
                Blocked: t('status_blocked'),
                NEW: t('reports_status_new'),
                DELETED: t('reports_status_deleted'),
            };
            const blob = await createAuditWorkbook(history, {
                sheet: t('reports_history'),
                headers: ['ID', t('col_pallet_id'), `${t('reports_date')} (Europe/Warsaw)`, t('reports_operator'),
                    t('reports_previous'), t('reports_next_status'), t('audit_export_event'),
                    t('report_description'), t('history_csv_reason'), t('history_comment')],
                status: value => statusLabels[value as keyof typeof statusLabels] ?? value,
                events: {unblock: t('history_unblocked'), status: t('audit_export_status_change'), update: t('audit_export_update')},
            });
            const url = URL.createObjectURL(blob);
            const downloadAnchor = document.createElement('a');
            downloadAnchor.setAttribute('href', url);
            downloadAnchor.setAttribute(
                'download',
                `PalletX_audit_${new Date().toLocaleDateString('sv-SE', {timeZone: 'Europe/Warsaw'})}.xlsx`,
            );
            document.body.appendChild(downloadAnchor);
            downloadAnchor.click();
            downloadAnchor.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            notify(language === 'pl' ? 'Operacja zakończona pomyślnie.' : 'Operation completed successfully.');
        } catch (error) {
            console.error('Error exporting audit trail:', error);
            notify(`${t('error_fetching_audit_history_title')}: ${getErrorMessage(error, t('error_connecting_to_encore'))}`, 'error');
        } finally {
            exportRunningRef.current = false;
            setIsExporting(false);
        }
    };

    return {
        data: {
            pallets: paginatedPallets,
            projects,
            models,
            isAddOpen,
            isBlockOpen,
            isEditOpen,
            selectedPalletForBlock,
            blockReason,
            selectedPalletForEdit,
            selectedPalletForDelete,
            selectedPalletForUnblock,
            unblockError, unblockComment,
            editFis, editMachine,
            editNests,
            editMaxCycles,
            editStatus,
            editBlockReason, editUnblockComment,
            editError,
            newId,
            newLastId,
            addMode,
            newModel,
            newProject,
            newMaxCycles,
            cycleSteppingEnabled,
            cycleStepEvery,
            cycleStepAmount,
            rangeCyclePreview,
            newNests,
            newFis, newMachine,
            validationError,
            blockError,
            totalFilteredPallets,
            sort,
            availableStock,
            blockedOrMaint,
            availablePalletsPercentage,
            paginatedPallets,
            pageSize,
            lastEdited,
            currentPage: safeCurrentPage,
            totalPages,
            availableModels,
            newPalletModels,
        },
        status: {
            isSubmitting,
            isRefreshing: isRefreshing || pageQuery.isFetching,
            isExporting,
            isInitialLoading: pageQuery.isPending && !pageQuery.data,
            isLoadError: pageQuery.isError,
            loadErrorMessage: pageQuery.isError ? getErrorMessage(pageQuery.error, t('error_connecting_to_encore')) : '',
            hasSummary: Boolean(pageQuery.data?.summary),
        },
        actions: {
            setSearchTerm,
            setSelectedProject,
            setSelectedModel,
            setSelectedStatus,
            setSelectedMachine,
            setSelectedFis,
            setCurrentPage,
            setSort: updateSort,
            setIsAddOpen: (open: boolean) => {
                setValidationError('');
                setIsAddOpen(open);
            },
            setIsEditOpen: (open: boolean) => {
                setEditError('');
                setIsEditOpen(open);
            },
            setIsBlockOpen: (open: boolean) => {
                setBlockError('');
                setIsBlockOpen(open);
            },
            setSelectedPalletForBlock,
            setBlockReason,
            setSelectedPalletForEdit,
            setSelectedPalletForDelete,
            setEditFis, setEditMachine,
            setEditNests,
            setEditMaxCycles,
            setEditStatus,
            setEditBlockReason, setEditUnblockComment,
            setEditError,
            setNewId,
            setNewLastId,
            setAddMode,
            setNewModel,
            setNewProject: (project: string) => {
                setNewProject(project);
                setNewModel('');
            },
            setNewMaxCycles,
            setCycleSteppingEnabled,
            setCycleStepEvery,
            setCycleStepAmount,
            setNewNests,
            setNewFis, setNewMachine,
            setValidationError,
            handleAddPallet,
            handleOpenAddPallet,
            handleCopyPallet,
            handleBlockClick,
            handleConfirmBlock,
            handleUnblock,
            handleConfirmUnblock, setUnblockComment,
            closeUnblock,
            handleConfirmDeletePallet,
            handleOpenEditModal,
            handleUpdatePallet,
            handleExportAuditTrail,
            handleRefreshPallets,
            setPageSize: updatePageSize,
        },
    };
};
