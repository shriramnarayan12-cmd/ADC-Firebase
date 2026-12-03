import { useState, useEffect, useMemo, FormEvent } from 'react';
import { db, auth } from './firebase';
import { collection, getDocs, doc, setDoc, deleteDoc } from 'firebase/firestore';
import {
  Calendar,
  Users,
  RefreshCw,
  Plus,
  Trash2,
  Edit2,
  CheckCircle,
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Search,
  X,
  Shield,
} from 'lucide-react';

interface FacultyProfile {
  id: string;
  name: string;
  ownedBatches: string[];
  updatedAt?: string;
}

interface SubstitutionRecord {
  id: string;
  date: string; // YYYY-MM-DD
  substituteFaculty: string;
  batchName: string;
  ownerFaculty: string;
  reason: string;
  createdAt?: string;
  updatedAt?: string;
}

interface AttendanceRecord {
  batch_name: string;
  date: string;
  sessionType?: string;
}

interface FacultySystemProps {
  activeView: string;
  allBatches: string[];
  userRole: 'admin' | 'basavanagudi' | 'rajajinagar' | 'online' | null;
  onBackToAdmin: () => void;
}

const getTodayISO = () => new Date().toLocaleDateString('en-CA');
const getCurrentMonthISO = () => getTodayISO().substring(0, 7);

export default function FacultySystem({
  activeView,
  allBatches,
  userRole,
  onBackToAdmin,
}: FacultySystemProps) {
  const isFacultyView =
    activeView === 'faculty-attendance-view' ||
    activeView === 'faculty-summary-view' ||
    activeView === 'faculty-manage-view';

  // --- Shared Cached Firestore Data (Zero reads until a Faculty view is opened) ---
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [profiles, setProfiles] = useState<FacultyProfile[]>([]);
  const [substitutions, setSubstitutions] = useState<SubstitutionRecord[]>([]);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // --- Screen A: Admin Manage Faculty State ---
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [facultyNameInput, setFacultyNameInput] = useState('');
  const [selectedOwnedBatches, setSelectedOwnedBatches] = useState<string[]>([]);
  const [batchSearch, setBatchSearch] = useState('');

  // --- Screen B: Faculty Substitution Attendance Form State ---
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [subForm, setSubForm] = useState({
    date: getTodayISO(),
    substituteFaculty: '',
    batchName: '',
    ownerFaculty: '',
    reason: '',
  });
  const [logMonthFilter, setLogMonthFilter] = useState<string>(getCurrentMonthISO());
  const [showAllLogs, setShowAllLogs] = useState<boolean>(false);

  // --- Screen C: Faculty Summary & Monthly Reports State ---
  const [reportMode, setReportMode] = useState<'all' | 'monthly'>('monthly');
  const [summaryMonth, setSummaryMonth] = useState<string>(getCurrentMonthISO());
  const [summarySearch, setSummarySearch] = useState<string>('');
  const [expandedFacultyId, setExpandedFacultyId] = useState<string | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  // --- Fetch All Required Data Once & Cache in Memory ---
  const loadFacultySystemData = async (showFeedback = false) => {
    if (!auth.currentUser) return;
    setIsLoading(true);
    try {
      const [profilesSnap, subsSnap, attSnap] = await Promise.all([
        getDocs(collection(db, 'faculty_profiles')),
        getDocs(collection(db, 'faculty_substitutions')),
        getDocs(collection(db, 'attendance')),
      ]);

      const loadedProfiles: FacultyProfile[] = [];
      profilesSnap.forEach((d) => {
        const data = d.data();
        loadedProfiles.push({
          id: d.id,
          name: String(data.name || '').trim(),
          ownedBatches: Array.isArray(data.ownedBatches) ? data.ownedBatches : [],
          updatedAt: data.updatedAt,
        });
      });
      loadedProfiles.sort((a, b) => a.name.localeCompare(b.name));

      const loadedSubs: SubstitutionRecord[] = [];
      subsSnap.forEach((d) => {
        const data = d.data();
        loadedSubs.push({
          id: d.id,
          date: String(data.date || ''),
          substituteFaculty: String(data.substituteFaculty || ''),
          batchName: String(data.batchName || ''),
          ownerFaculty: String(data.ownerFaculty || ''),
          reason: String(data.reason || ''),
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        });
      });
      loadedSubs.sort((a, b) => b.date.localeCompare(a.date));

      const loadedAtt: AttendanceRecord[] = [];
      attSnap.forEach((d) => {
        const data = d.data();
        loadedAtt.push({
          batch_name: String(data.batch_name || ''),
          date: String(data.date || ''),
          sessionType: data.sessionType,
        });
      });

      setProfiles(loadedProfiles);
      setSubstitutions(loadedSubs);
      setAllAttendance(loadedAtt);
      setHasLoaded(true);

      if (showFeedback) {
        showToast('Data refreshed from Firebase.');
      }
    } catch (err) {
      console.error('Error loading Faculty System data:', err);
      showToast('Failed to load faculty data. Please check Firestore rules or connection.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isFacultyView && !hasLoaded) {
      loadFacultySystemData(false);
    }
  }, [isFacultyView, hasLoaded]);

  // --- Helper: Map of Batch Name -> Current Owner Name ---
  const batchOwnerMap = useMemo(() => {
    const map: Record<string, string> = {};
    profiles.forEach((p) => {
      p.ownedBatches.forEach((b) => {
        map[b] = p.name;
      });
    });
    return map;
  }, [profiles]);

  const sortedFacultyNames = useMemo(
    () => profiles.map((p) => p.name).sort((a, b) => a.localeCompare(b)),
    [profiles]
  );

  // Merge allBatches from students with any batches already assigned to profiles so nothing disappears
  const masterBatchList = useMemo(() => {
    const set = new Set<string>(allBatches);
    profiles.forEach((p) => p.ownedBatches.forEach((b) => set.add(b)));
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [allBatches, profiles]);

  // ============================================================================
  // HANDLERS: SCREEN A — ADMIN MANAGE FACULTY & BATCH OWNERSHIP
  // ============================================================================

  const resetProfileForm = () => {
    setEditingProfileId(null);
    setFacultyNameInput('');
    setSelectedOwnedBatches([]);
    setBatchSearch('');
  };

  const toggleBatchCheckbox = (batch: string) => {
    setSelectedOwnedBatches((prev) =>
      prev.includes(batch) ? prev.filter((b) => b !== batch) : [...prev, batch]
    );
  };

  const handleEditProfile = (profile: FacultyProfile) => {
    setEditingProfileId(profile.id);
    setFacultyNameInput(profile.name);
    setSelectedOwnedBatches([...profile.ownedBatches]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (userRole !== 'admin') return;

    const cleanName = facultyNameInput.trim();
    if (!cleanName) {
      alert('Please enter a faculty name.');
      return;
    }

    // Prevent duplicate faculty names
    const duplicate = profiles.find(
      (p) =>
        p.name.trim().toLowerCase() === cleanName.toLowerCase() &&
        p.id !== editingProfileId
    );
    if (duplicate) {
      alert(`A faculty member named "${duplicate.name}" already exists.`);
      return;
    }

    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const targetId = editingProfileId || `fac_${Date.now()}`;
      const previousProfile = editingProfileId
        ? profiles.find((p) => p.id === editingProfileId)
        : null;
      const oldName = previousProfile ? previousProfile.name : null;

      // Enforce strictly 1 owner per batch:
      // Remove any newly selected batches from other faculty who previously owned them
      const affectedOthers = profiles.filter(
        (p) =>
          p.id !== targetId &&
          p.ownedBatches.some((b) => selectedOwnedBatches.includes(b))
      );

      const updatedOtherMap: Record<string, string[]> = {};
      for (const other of affectedOthers) {
        const remaining = other.ownedBatches.filter(
          (b) => !selectedOwnedBatches.includes(b)
        );
        updatedOtherMap[other.id] = remaining;
        await setDoc(
          doc(db, 'faculty_profiles', other.id),
          { ownedBatches: remaining, updatedAt: now },
          { merge: true }
        );
      }

      const newProfile: FacultyProfile = {
        id: targetId,
        name: cleanName,
        ownedBatches: [...selectedOwnedBatches].sort((a, b) => a.localeCompare(b)),
        updatedAt: now,
      };

      await setDoc(doc(db, 'faculty_profiles', targetId), {
        name: newProfile.name,
        ownedBatches: newProfile.ownedBatches,
        updatedAt: now,
      });

      // If faculty name was edited, keep past substitution logs synced with the new name
      if (oldName && oldName !== cleanName) {
        const subsToSync = substitutions.filter(
          (s) => s.substituteFaculty === oldName || s.ownerFaculty === oldName
        );
        for (const sub of subsToSync) {
          const updatedFields: Partial<SubstitutionRecord> = { updatedAt: now };
          if (sub.substituteFaculty === oldName) updatedFields.substituteFaculty = cleanName;
          if (sub.ownerFaculty === oldName) updatedFields.ownerFaculty = cleanName;
          await setDoc(doc(db, 'faculty_substitutions', sub.id), updatedFields, { merge: true });
        }
        if (subsToSync.length > 0) {
          setSubstitutions((prev) =>
            prev.map((s) => ({
              ...s,
              substituteFaculty: s.substituteFaculty === oldName ? cleanName : s.substituteFaculty,
              ownerFaculty: s.ownerFaculty === oldName ? cleanName : s.ownerFaculty,
            }))
          );
        }
      }

      setProfiles((prev) => {
        const cleaned = prev.map((p) =>
          updatedOtherMap[p.id] !== undefined
            ? { ...p, ownedBatches: updatedOtherMap[p.id], updatedAt: now }
            : p
        );
        const exists = cleaned.some((p) => p.id === targetId);
        const nextList = exists
          ? cleaned.map((p) => (p.id === targetId ? newProfile : p))
          : [...cleaned, newProfile];
        return nextList.sort((a, b) => a.name.localeCompare(b.name));
      });

      showToast(
        editingProfileId
          ? `Updated ${cleanName} successfully.`
          : `Added ${cleanName} successfully.`
      );
      resetProfileForm();
    } catch (err) {
      console.error('Error saving faculty profile:', err);
      showToast('Failed to save faculty profile.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteProfile = async (profile: FacultyProfile) => {
    if (userRole !== 'admin') return;
    const ok = confirm(
      `Delete faculty "${profile.name}"? Their owned batches will become unassigned until reassigned.`
    );
    if (!ok) return;

    setIsSaving(true);
    try {
      await deleteDoc(doc(db, 'faculty_profiles', profile.id));
      setProfiles((prev) => prev.filter((p) => p.id !== profile.id));
      if (editingProfileId === profile.id) resetProfileForm();
      showToast(`Deleted ${profile.name}.`);
    } catch (err) {
      console.error('Error deleting faculty profile:', err);
      showToast('Failed to delete faculty profile.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // ============================================================================
  // HANDLERS: SCREEN B — FACULTY ATTENDANCE (SUBSTITUTION LOGGING)
  // ============================================================================

  const resetSubForm = () => {
    setEditingSubId(null);
    setSubForm({
      date: getTodayISO(),
      substituteFaculty: '',
      batchName: '',
      ownerFaculty: '',
      reason: '',
    });
  };

  const handleSaveSubstitution = async (e: FormEvent) => {
    e.preventDefault();

    const { date, substituteFaculty, batchName, ownerFaculty } = subForm;
    const cleanReason = subForm.reason.trim();

    if (!date || !substituteFaculty || !batchName || !ownerFaculty || !cleanReason) {
      alert('Please fill in all fields (Date, Who are you, Batch, Owner Faculty, and Reason).');
      return;
    }

    // SAFEGUARD 1: Block selecting self in both dropdowns
    if (substituteFaculty.trim().toLowerCase() === ownerFaculty.trim().toLowerCase()) {
      alert(
        `Blocked: "${substituteFaculty}" cannot be selected as both the substitute and the batch owner.`
      );
      return;
    }

    // SAFEGUARD 2: Block substituting for a batch owned by the selected faculty
    const subProfile = profiles.find(
      (p) => p.name.trim().toLowerCase() === substituteFaculty.trim().toLowerCase()
    );
    if (subProfile && subProfile.ownedBatches.includes(batchName)) {
      alert(
        `Blocked: "${batchName}" is owned by ${substituteFaculty}. You cannot log a substitution for your own batch.`
      );
      return;
    }

    const newDocId = `${batchName}_${date}`.replace(/\//g, '-');

    // SAFEGUARD 3: Duplicate Block (Batch + Date)
    const existingDuplicate = substitutions.find(
      (s) => s.id === newDocId && s.id !== editingSubId
    );
    if (existingDuplicate) {
      alert(
        `Duplicate Blocked: A substitution is already logged for "${batchName}" on ${date} (Substitute: ${existingDuplicate.substituteFaculty}). Contact Admin if this needs to be edited.`
      );
      return;
    }

    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      const payload = {
        date,
        substituteFaculty,
        batchName,
        ownerFaculty,
        reason: cleanReason,
        createdAt: editingSubId
          ? substitutions.find((s) => s.id === editingSubId)?.createdAt || now
          : now,
        updatedAt: now,
      };

      // If Admin edited and changed the batch or date, delete old doc first
      if (editingSubId && editingSubId !== newDocId) {
        await deleteDoc(doc(db, 'faculty_substitutions', editingSubId));
      }

      await setDoc(doc(db, 'faculty_substitutions', newDocId), payload);

      const savedRecord: SubstitutionRecord = { id: newDocId, ...payload };

      setSubstitutions((prev) => {
        const filtered = prev.filter((s) => s.id !== editingSubId && s.id !== newDocId);
        return [savedRecord, ...filtered].sort((a, b) => b.date.localeCompare(a.date));
      });

      showToast(
        editingSubId
          ? 'Substitution entry updated!'
          : 'Substitution attendance saved successfully!'
      );
      resetSubForm();
    } catch (err) {
      console.error('Error saving substitution:', err);
      showToast('Failed to save substitution. Please try again.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditSubstitution = (sub: SubstitutionRecord) => {
    if (userRole !== 'admin') return;
    setEditingSubId(sub.id);
    setSubForm({
      date: sub.date,
      substituteFaculty: sub.substituteFaculty,
      batchName: sub.batchName,
      ownerFaculty: sub.ownerFaculty,
      reason: sub.reason,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteSubstitution = async (sub: SubstitutionRecord) => {
    if (userRole !== 'admin') return;
    const ok = confirm(
      `Delete substitution entry for "${sub.batchName}" on ${sub.date} (Substitute: ${sub.substituteFaculty})?`
    );
    if (!ok) return;

    setIsSaving(true);
    try {
      await deleteDoc(doc(db, 'faculty_substitutions', sub.id));
      setSubstitutions((prev) => prev.filter((s) => s.id !== sub.id));
      if (editingSubId === sub.id) resetSubForm();
      showToast('Substitution entry deleted.');
    } catch (err) {
      console.error('Error deleting substitution:', err);
      showToast('Failed to delete substitution.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const filteredLogs = useMemo(() => {
    if (showAllLogs) return substitutions;
    return substitutions.filter((s) => s.date.startsWith(logMonthFilter));
  }, [substitutions, showAllLogs, logMonthFilter]);

  // ============================================================================
  // CALCULATIONS: SCREEN C — FACULTY SUMMARY & MONTHLY REPORTS
  // ============================================================================

  const summaryCards = useMemo(() => {
    // 1. Filter student attendance strictly to Regular & Re-Scheduled (matches App.tsx rule)
    const validAttendance = allAttendance.filter((rec) => {
      const type = (rec.sessionType || 'Regular').trim();
      const isValidType = type === 'Regular' || type === 'Re-Scheduled';
      if (!isValidType) return false;
      if (reportMode === 'monthly') {
        return Boolean(rec.date && rec.date.startsWith(summaryMonth));
      }
      return true;
    });

    // 2. Count total valid classes per batch
    const batchClassCounts: Record<string, number> = {};
    validAttendance.forEach((rec) => {
      if (!rec.batch_name) return;
      batchClassCounts[rec.batch_name] = (batchClassCounts[rec.batch_name] || 0) + 1;
    });

    // 3. Filter substitutions by selected range
    const rangeSubs =
      reportMode === 'monthly'
        ? substitutions.filter((s) => s.date.startsWith(summaryMonth))
        : substitutions;

    // 4. Build summary per faculty
    return profiles
      .filter((p) =>
        p.name.toLowerCase().includes(summarySearch.trim().toLowerCase())
      )
      .map((fac) => {
        const facLower = fac.name.trim().toLowerCase();

        // Owned batch breakdown
        const batchBreakdown = fac.ownedBatches.map((batch) => {
          const totalHappened = batchClassCounts[batch] || 0;
          const outsideSubsForBatch = rangeSubs.filter(
            (s) =>
              s.batchName === batch &&
              s.substituteFaculty.trim().toLowerCase() !== facLower
          ).length;

          const doneByOwner = Math.max(0, totalHappened - outsideSubsForBatch);

          return {
            batch,
            totalHappened,
            outsideSubsForBatch,
            doneByOwner,
          };
        });

        const totalOwnBatchClassesDone = batchBreakdown.reduce(
          (sum, b) => sum + b.doneByOwner,
          0
        );

        // Substitution classes taken by this faculty for other batches
        const subsDoneList = rangeSubs.filter(
          (s) => s.substituteFaculty.trim().toLowerCase() === facLower
        );

        const totalSubsDone = subsDoneList.length;
        const grandTotalClasses = totalOwnBatchClassesDone + totalSubsDone;

        return {
          profile: fac,
          batchBreakdown,
          totalOwnBatchClassesDone,
          subsDoneList,
          totalSubsDone,
          grandTotalClasses,
        };
      });
  }, [profiles, allAttendance, substitutions, reportMode, summaryMonth, summarySearch]);

  if (!isFacultyView) return null;

  return (
    <div className="view active">
      {/* ==================================================================== */}
      {/* SCREEN A: ADMIN PANEL — MANAGE FACULTY & BATCHES                     */}
      {/* ==================================================================== */}
      {activeView === 'faculty-manage-view' && (
        <div className="max-w-5xl mx-auto p-3 md:p-5">
          {userRole !== 'admin' ? (
            <div className="bg-red-50 border border-red-200 text-red-700 p-6 rounded-xl text-center">
              <Shield className="w-8 h-8 mx-auto mb-2" />
              <h3 className="font-bold text-lg">Admin Access Only</h3>
              <p className="text-sm mt-1">Only administrators can add, update, or delete faculty batch ownership.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div>
                  <h2 className="text-xl md:text-2xl font-bold text-[#800000] m-0">
                    Manage Faculty &amp; Batch Ownership
                  </h2>
                  <p className="text-xs md:text-sm text-gray-600 mt-1">
                    Add faculty names and assign the batches they own (1 faculty per batch).
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => loadFacultySystemData(true)}
                    disabled={isLoading}
                    className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={onBackToAdmin}
                    className="px-3 py-2 bg-gray-700 text-white rounded-lg text-sm font-semibold hover:bg-gray-800"
                  >
                    ← Back to Admin
                  </button>
                </div>
              </div>

              {/* Add / Edit Faculty Card */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mb-6">
                <div className="flex items-center justify-between mb-4 border-b pb-3">
                  <h3 className="text-base font-bold text-gray-900 flex items-center gap-2 m-0">
                    {editingProfileId ? (
                      <>
                        <Edit2 className="w-4 h-4 text-amber-600" />
                        Update Faculty &amp; Owned Batches
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4 text-[#800000]" />
                        Add New Faculty
                      </>
                    )}
                  </h3>
                  {editingProfileId && (
                    <button
                      type="button"
                      onClick={resetProfileForm}
                      className="text-xs font-semibold text-gray-500 hover:text-gray-800 flex items-center gap-1"
                    >
                      <X className="w-4 h-4" /> Cancel Edit
                    </button>
                  )}
                </div>

                <form onSubmit={handleSaveProfile} className="space-y-4">
                  <div>
                    <label className="block text-sm font-bold text-gray-700 mb-1">
                      Faculty Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={facultyNameInput}
                      onChange={(e) => setFacultyNameInput(e.target.value)}
                      placeholder="e.g., Maanvi"
                      className="w-full p-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#800000]"
                    />
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <label className="text-sm font-bold text-gray-700">
                        Assign Owned Batches ({selectedOwnedBatches.length} selected)
                      </label>
                      <div className="relative w-full sm:w-64">
                        <Search className="w-4 h-4 text-gray-400 absolute left-2.5 top-2.5" />
                        <input
                          type="text"
                          value={batchSearch}
                          onChange={(e) => setBatchSearch(e.target.value)}
                          placeholder="Filter batches..."
                          className="w-full pl-8 pr-3 py-1.5 border border-gray-300 rounded-lg text-xs"
                        />
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto border border-gray-200 rounded-lg p-3 bg-gray-50 grid grid-cols-1 md:grid-cols-2 gap-2">
                      {masterBatchList
                        .filter((b) => b.toLowerCase().includes(batchSearch.trim().toLowerCase()))
                        .map((batch) => {
                          const isChecked = selectedOwnedBatches.includes(batch);
                          const currentOwner = batchOwnerMap[batch];
                          const isOwnedByOther =
                            currentOwner &&
                            currentOwner.toLowerCase() !== facultyNameInput.trim().toLowerCase() &&
                            profiles.find((p) => p.id === editingProfileId)?.name !== currentOwner;

                          return (
                            <label
                              key={batch}
                              className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer text-sm transition-colors ${
                                isChecked
                                  ? 'bg-[#800000]/10 border-[#800000] font-semibold'
                                  : 'bg-white border-gray-200 hover:bg-gray-100'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleBatchCheckbox(batch)}
                                className="mt-0.5 w-4 h-4 accent-[#800000]"
                              />
                              <div className="flex-1 leading-tight">
                                <div className="text-gray-900">{batch}</div>
                                {isOwnedByOther && (
                                  <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                                    Currently owned by: {currentOwner} (will transfer on save)
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      {masterBatchList.length === 0 && (
                        <p className="text-sm text-gray-500 col-span-2 text-center py-4">
                          No batches loaded yet.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-5 py-2.5 bg-[#800000] text-white font-bold rounded-lg text-sm hover:bg-[#660000] disabled:opacity-60"
                    >
                      {isSaving
                        ? 'Saving...'
                        : editingProfileId
                        ? '💾 Update Faculty'
                        : '➕ Save Faculty'}
                    </button>
                    {editingProfileId && (
                      <button
                        type="button"
                        onClick={resetProfileForm}
                        className="px-4 py-2.5 bg-gray-200 text-gray-800 font-semibold rounded-lg text-sm hover:bg-gray-300"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              </div>

              {/* Existing Faculty Directory */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
                <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#800000]" />
                  Registered Faculty ({profiles.length})
                </h3>

                {isLoading ? (
                  <p className="text-sm text-gray-500 py-6 text-center">Loading faculty profiles...</p>
                ) : profiles.length === 0 ? (
                  <p className="text-sm text-gray-500 py-6 text-center italic">
                    No faculty added yet. Use the form above to add your first faculty member.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {profiles.map((prof) => (
                      <div
                        key={prof.id}
                        className="p-4 border border-gray-200 rounded-lg bg-gray-50/70 flex flex-col md:flex-row md:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="font-bold text-gray-900 text-base">
                            {prof.name}{' '}
                            <span className="text-xs font-semibold bg-[#800000]/10 text-[#800000] px-2 py-0.5 rounded-full ml-1">
                              {prof.ownedBatches.length}{' '}
                              {prof.ownedBatches.length === 1 ? 'Batch' : 'Batches'}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {prof.ownedBatches.length > 0 ? (
                              prof.ownedBatches.map((b) => (
                                <span
                                  key={b}
                                  className="text-xs bg-white border border-gray-300 text-gray-700 px-2 py-0.5 rounded"
                                >
                                  {b}
                                </span>
                              ))
                            ) : (
                              <span className="text-xs text-gray-400 italic">No batches assigned</span>
                            )}
                          </div>
                        </div>

                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditProfile(prof)}
                            className="px-3 py-1.5 bg-amber-600 text-white rounded-md text-xs font-bold hover:bg-amber-700 flex items-center gap-1"
                          >
                            <Edit2 className="w-3.5 h-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteProfile(prof)}
                            className="px-3 py-1.5 bg-red-600 text-white rounded-md text-xs font-bold hover:bg-red-700 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SCREEN B: FACULTY ATTENDANCE (SUBSTITUTION LOGGING)                  */}
      {/* ==================================================================== */}
      {activeView === 'faculty-attendance-view' && (
        <div className="max-w-4xl mx-auto p-3 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-xl md:text-2xl font-bold text-[#800000] m-0 flex items-center gap-2">
                <Calendar className="w-6 h-6" />
                Faculty Attendance (Substitution)
              </h2>
              <p className="text-xs md:text-sm text-gray-600 mt-1">
                Log when a faculty member takes another faculty member&apos;s batch as a substitute.
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadFacultySystemData(true)}
              disabled={isLoading}
              className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Substitution Entry Form */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mb-6">
            {editingSubId && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-lg flex items-center justify-between text-sm text-amber-900">
                <span className="font-semibold">Admin Edit Mode: Updating existing substitution entry</span>
                <button
                  type="button"
                  onClick={resetSubForm}
                  className="text-xs font-bold underline"
                >
                  Cancel Edit
                </button>
              </div>
            )}

            {profiles.length === 0 && !isLoading ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-sm">
                No faculty members have been added yet. Ask Admin to add faculty names in{' '}
                <strong>Admin → Manage Faculty &amp; Batches</strong> first.
              </div>
            ) : (
              <form onSubmit={handleSaveSubstitution} className="space-y-4">
                {/* 1. Date Picker */}
                <div>
                  <label className="block text-sm font-bold text-gray-800 mb-1">
                    1. Select Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={subForm.date}
                    onChange={(e) => setSubForm({ ...subForm, date: e.target.value })}
                    className="w-full p-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#800000]"
                  />
                </div>

                {/* 2. Who are you? */}
                <div>
                  <label className="block text-sm font-bold text-gray-800 mb-1">
                    2. Who are you? (Substitute Faculty) *
                  </label>
                  <select
                    required
                    value={subForm.substituteFaculty}
                    onChange={(e) =>
                      setSubForm({ ...subForm, substituteFaculty: e.target.value })
                    }
                    className="w-full p-2.5 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:border-[#800000]"
                  >
                    <option value="">-- Select Your Name --</option>
                    {sortedFacultyNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 3. Select Batch Taken as Substitution */}
                <div>
                  <label className="block text-sm font-bold text-gray-800 mb-1">
                    3. Select Batch Taken as Substitution (All Branches) *
                  </label>
                  <select
                    required
                    value={subForm.batchName}
                    onChange={(e) => setSubForm({ ...subForm, batchName: e.target.value })}
                    className="w-full p-2.5 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:border-[#800000]"
                  >
                    <option value="">-- Select Batch --</option>
                    {masterBatchList.map((batch) => (
                      <option key={batch} value={batch}>
                        {batch}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 4. Whose batch does this belong to? */}
                <div>
                  <label className="block text-sm font-bold text-gray-800 mb-1">
                    4. Whose batch does this belong to? (Main Faculty) *
                  </label>
                  <select
                    required
                    value={subForm.ownerFaculty}
                    onChange={(e) => setSubForm({ ...subForm, ownerFaculty: e.target.value })}
                    className="w-full p-2.5 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:border-[#800000]"
                  >
                    <option value="">-- Select Main Faculty --</option>
                    {sortedFacultyNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 5. Reason */}
                <div>
                  <label className="block text-sm font-bold text-gray-800 mb-1">
                    5. Reason (Why main faculty didn&apos;t take it &amp; why substitution was needed) *
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={subForm.reason}
                    onChange={(e) => setSubForm({ ...subForm, reason: e.target.value })}
                    placeholder="Enter exact reason for substitution..."
                    className="w-full p-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#800000]"
                  />
                </div>

                {/* 6. Save Button */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="w-full py-3 bg-[#800000] text-white font-bold rounded-lg text-sm hover:bg-[#660000] transition-colors disabled:opacity-60"
                  >
                    {isSaving
                      ? 'Saving...'
                      : editingSubId
                      ? '💾 Update Substitution Entry'
                      : '✅ Save Substitution Attendance'}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Logged Substitutions History */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 border-b pb-3">
              <h3 className="text-base font-bold text-gray-900 m-0">
                Substitution Log ({filteredLogs.length})
              </h3>
              <div className="flex items-center gap-2">
                {!showAllLogs && (
                  <input
                    type="month"
                    value={logMonthFilter}
                    onChange={(e) => setLogMonthFilter(e.target.value)}
                    className="p-1.5 border border-gray-300 rounded-md text-xs"
                  />
                )}
                <button
                  type="button"
                  onClick={() => setShowAllLogs(!showAllLogs)}
                  className="px-3 py-1.5 bg-gray-100 border border-gray-300 rounded-md text-xs font-semibold text-gray-700 hover:bg-gray-200"
                >
                  {showAllLogs ? 'Filter by Month' : 'Show All Time'}
                </button>
              </div>
            </div>

            {isLoading ? (
              <p className="text-sm text-gray-500 text-center py-6">Loading substitution log...</p>
            ) : filteredLogs.length === 0 ? (
              <p className="text-sm text-gray-500 text-center py-6 italic">
                No substitution entries recorded for this period.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredLogs.map((sub) => (
                  <div
                    key={sub.id}
                    className="p-4 border border-gray-200 rounded-lg bg-gray-50/60"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <span className="inline-block text-xs font-bold bg-[#800000] text-white px-2.5 py-0.5 rounded-full mr-2">
                          📅 {sub.date}
                        </span>
                        <span className="font-bold text-gray-900 text-sm">{sub.batchName}</span>
                      </div>

                      {userRole === 'admin' && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleEditSubstitution(sub)}
                            className="px-2.5 py-1 bg-amber-600 text-white rounded text-xs font-bold hover:bg-amber-700 flex items-center gap-1"
                          >
                            <Edit2 className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSubstitution(sub)}
                            className="px-2.5 py-1 bg-red-600 text-white rounded text-xs font-bold hover:bg-red-700 flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-2 text-sm text-gray-800">
                      <span className="font-semibold text-green-800">{sub.substituteFaculty}</span>{' '}
                      <span className="text-gray-500">substituted for</span>{' '}
                      <span className="font-semibold text-amber-800">{sub.ownerFaculty}</span>
                    </div>

                    <p className="mt-1.5 text-xs text-gray-600 bg-white p-2 rounded border border-gray-200 italic mb-0">
                      &ldquo;{sub.reason}&rdquo;
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SCREEN C: FACULTY SUMMARY & MONTHLY REPORTS                          */}
      {/* ==================================================================== */}
      {activeView === 'faculty-summary-view' && (
        <div className="max-w-5xl mx-auto p-3 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-xl md:text-2xl font-bold text-[#800000] m-0 flex items-center gap-2">
                <BookOpen className="w-6 h-6" />
                Faculty Summary &amp; Monthly Reports
              </h2>
              <p className="text-xs md:text-sm text-gray-600 mt-1">
                Live class counts across all branches (Regular &amp; Re-Scheduled sessions only).
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadFacultySystemData(true)}
              disabled={isLoading}
              className="px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-50 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Filter Bar: Monthly vs All Time + Faculty Search */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 mb-6 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setReportMode('monthly')}
                className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
                  reportMode === 'monthly'
                    ? 'bg-[#800000] text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                Monthly Report
              </button>
              <button
                type="button"
                onClick={() => setReportMode('all')}
                className={`px-4 py-2 rounded-lg text-sm font-bold transition-colors ${
                  reportMode === 'all'
                    ? 'bg-[#800000] text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                All Time
              </button>

              {reportMode === 'monthly' && (
                <input
                  type="month"
                  value={summaryMonth}
                  onChange={(e) => setSummaryMonth(e.target.value)}
                  className="p-2 border border-gray-300 rounded-lg text-sm font-semibold text-gray-800 ml-1"
                />
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={summarySearch}
                onChange={(e) => setSummarySearch(e.target.value)}
                placeholder="Search faculty..."
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm"
              />
            </div>
          </div>

          {/* Faculty Summary Cards */}
          {isLoading ? (
            <div className="bg-white rounded-xl p-10 text-center text-gray-500 border border-gray-200">
              Calculating faculty summary...
            </div>
          ) : summaryCards.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center text-gray-500 border border-gray-200 italic">
              No faculty profiles found. Add faculty in Admin → Manage Faculty &amp; Batches.
            </div>
          ) : (
            <div className="space-y-5">
              {summaryCards.map((item, idx) => {
                const isExpanded = expandedFacultyId === item.profile.id;
                return (
                  <div
                    key={item.profile.id}
                    className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden"
                  >
                    {/* Card Header */}
                    <div className="bg-gradient-to-r from-[#800000] to-[#5a0000] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-bold m-0">
                          {idx + 1}. {item.profile.name}
                        </h3>
                        <p className="text-xs text-amber-200 mt-0.5 mb-0">
                          Owns {item.profile.ownedBatches.length}{' '}
                          {item.profile.ownedBatches.length === 1 ? 'batch' : 'batches'} •{' '}
                          {reportMode === 'monthly' ? `Month: ${summaryMonth}` : 'All Time'}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <div className="bg-white/15 px-3 py-1.5 rounded-lg text-center">
                          <div className="text-[10px] uppercase tracking-wider text-amber-200">
                            Own Batches
                          </div>
                          <div className="text-base font-bold">
                            {item.totalOwnBatchClassesDone}
                          </div>
                        </div>
                        <div className="bg-white/15 px-3 py-1.5 rounded-lg text-center">
                          <div className="text-[10px] uppercase tracking-wider text-amber-200">
                            Substitutions Done
                          </div>
                          <div className="text-base font-bold">{item.totalSubsDone}</div>
                        </div>
                        <div className="bg-[#d4af37] text-[#240c0c] px-3.5 py-1.5 rounded-lg text-center">
                          <div className="text-[10px] uppercase tracking-wider font-bold">
                            Total Classes
                          </div>
                          <div className="text-base font-extrabold">
                            {item.grandTotalClasses}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Card Body */}
                    <div className="p-5 space-y-4">
                      {/* Owned Batches Breakdown Table */}
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                          Owned Batches Breakdown
                        </h4>
                        {item.batchBreakdown.length === 0 ? (
                          <p className="text-sm text-gray-400 italic">No owned batches assigned.</p>
                        ) : (
                          <div className="overflow-x-auto border border-gray-200 rounded-lg">
                            <table className="w-full text-sm text-left border-collapse">
                              <thead>
                                <tr className="bg-gray-50 border-b border-gray-200 text-xs text-gray-600">
                                  <th className="py-2 px-3">Batch Name</th>
                                  <th className="py-2 px-3 text-center">Classes Happened</th>
                                  <th className="py-2 px-3 text-center">Outside Sub Taken</th>
                                  <th className="py-2 px-3 text-center">
                                    Done by {item.profile.name}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {item.batchBreakdown.map((b) => (
                                  <tr key={b.batch} className="border-b border-gray-100 last:border-none">
                                    <td className="py-2 px-3 font-medium text-gray-900">{b.batch}</td>
                                    <td className="py-2 px-3 text-center text-gray-700">
                                      {b.totalHappened}
                                    </td>
                                    <td className="py-2 px-3 text-center text-amber-700 font-semibold">
                                      {b.outsideSubsForBatch > 0 ? `-${b.outsideSubsForBatch}` : '0'}
                                    </td>
                                    <td className="py-2 px-3 text-center font-bold text-green-700">
                                      {b.doneByOwner}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Substitutions Taken by This Faculty */}
                      <div className="border-t border-gray-100 pt-3">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFacultyId(isExpanded ? null : item.profile.id)
                          }
                          className="w-full flex items-center justify-between text-left text-sm font-bold text-gray-800 hover:text-[#800000]"
                        >
                          <span>
                            Classes Done as Substitute for Other Batches ({item.totalSubsDone})
                          </span>
                          {item.totalSubsDone > 0 &&
                            (isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            ))}
                        </button>

                        {isExpanded && item.subsDoneList.length > 0 && (
                          <div className="mt-3 space-y-2">
                            {item.subsDoneList.map((sub) => (
                              <div
                                key={sub.id}
                                className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs"
                              >
                                <div className="flex flex-wrap justify-between gap-1 font-bold text-gray-900">
                                  <span>
                                    📅 {sub.date} — {sub.batchName}
                                  </span>
                                  <span className="text-amber-800">
                                    Owner: {sub.ownerFaculty}
                                  </span>
                                </div>
                                <p className="text-gray-600 italic mt-1 mb-0">
                                  Reason: &ldquo;{sub.reason}&rdquo;
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg shadow-lg text-white text-sm font-semibold flex items-center gap-2 ${
            toast.type === 'error' ? 'bg-red-700' : 'bg-green-700'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4" />
          ) : (
            <CheckCircle className="w-4 h-4" />
          )}
          {toast.message}
        </div>
      )}
    </div>
  );
}
