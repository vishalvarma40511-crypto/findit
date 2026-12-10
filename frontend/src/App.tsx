import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Compass,
  Heart,
  KeyRound,
  Laptop,
  MapPin,
  Menu,
  PackageCheck,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Upload,
  X,
} from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { AuthGate } from "./AuthGate";
import {
  FindHubMap,
  MapLocationPicker,
  envMapsKey,
  loadStoredMapsKey,
  reverseGeocode,
  saveStoredMapsKey,
} from "./GoogleMaps";
import {
  auth,
  confirmRemoteReturn,
  createRemoteClaim,
  createRemoteReport,
  errorMessage,
  firebaseConfigured,
  getRemoteMatches,
  getWorkspace,
  isVerifiedAccount,
  matchRemoteFoundItem,
  reviewRemoteClaim,
  reviewRemoteFoundReport,
  signOutUser,
  updateRemoteItemStatus,
} from "./firebase";

type Page = "home" | "browse" | "report" | "matches" | "claim" | "track" | "pickup" | "admin";
type DemoRole = "student" | "finder" | "administrator";
type ItemStatus =
  | "Reported"
  | "Needs review"
  | "Possible match"
  | "Claim under review"
  | "Ready for pickup"
  | "Returned";
type ClaimStatus = "under_review" | "approved" | "rejected" | "flagged" | "returned";
export type Coordinates = { latitude: number; longitude: number; accuracyMeters: number; capturedAt: string };
export type CampusItem = {
  id: string;
  type: "lost" | "found";
  title: string;
  category: string;
  color: string;
  size?: string;
  marks?: string;
  description?: string;
  date: string;
  location: string;
  privateClue?: string;
  photo?: string;
  geo?: Coordinates;
  approxGeo?: { latitude: number; longitude: number; radiusMeters: number };
  aiGenerated?: boolean;
  aiReviewed?: boolean;
  aiConfidence?: number;
  missingDetails?: string[];
  status: ItemStatus;
  reporter: string;
  sample: boolean;
};
export type Claim = {
  id: string;
  itemId: string;
  lostReportId: string;
  claimant: string;
  email: string;
  answer: string;
  status: ClaimStatus;
  handoverCode?: string;
  isClaimant?: boolean;
  isFinder?: boolean;
  createdAt: string;
};
export type MatchSuggestion = {
  id?: string;
  itemId: string;
  lostReportId: string;
  score: number;
  reasons: string[];
  summary: string;
  createdAt?: string;
};
export type SavedData = { items: CampusItem[]; claims: Claim[]; matches?: MatchSuggestion[] };

const foundSamples: CampusItem[] = [
  {
    id: "found-thermos",
    type: "found",
    title: "Insulated water bottle",
    category: "Bottle",
    color: "Navy blue",
    size: "750 ml",
    marks: "Small white mountain sticker on the base",
    description: "Metal bottle with a flip-top lid. Clean and in good condition.",
    date: "2026-12-09",
    location: "Arts Quad",
    status: "Claim under review",
    reporter: "CampusFind team",
    sample: true,
  },
  {
    id: "found-notebook",
    type: "found",
    title: "Linen notebook",
    category: "Books & stationery",
    color: "Sage green",
    size: "A5",
    marks: "Elastic closure band",
    description: "A5 hardcover notebook, found closed on a study table.",
    date: "2026-12-10",
    location: "Morrow Library",
    status: "Reported",
    reporter: "CampusFind team",
    sample: true,
  },
  {
    id: "found-keys",
    type: "found",
    title: "Set of keys",
    category: "Keys",
    color: "Silver",
    size: "Small keyring",
    marks: "Three keys with a brass ring",
    description: "Three keys on a simple brass keyring.",
    date: "2026-12-08",
    location: "Student Union",
    status: "Reported",
    reporter: "CampusFind team",
    sample: true,
  },
  {
    id: "found-earbuds",
    type: "found",
    title: "Wireless earbuds case",
    category: "Electronics",
    color: "White",
    size: "Small",
    marks: "No visible marks",
    description: "Compact white charging case, no earbuds inside.",
    date: "2026-12-07",
    location: "North Science Hall",
    status: "Reported",
    reporter: "CampusFind team",
    sample: true,
  },
  {
    id: "found-scarf",
    type: "found",
    title: "Knitted scarf",
    category: "Clothing",
    color: "Rust orange",
    size: "Long",
    marks: "Chunky knit pattern",
    description: "Soft, chunky knit scarf folded neatly.",
    date: "2026-12-06",
    location: "West Gate Café",
    status: "Reported",
    reporter: "CampusFind team",
    sample: true,
  },
];

const sampleLost: CampusItem = {
  id: "lost-demo",
  type: "lost",
  title: "Navy insulated bottle",
  category: "Bottle",
  color: "Navy blue",
  size: "750 ml",
  marks: "White mountain sticker",
  description: "Tall metal bottle with a flip-top lid.",
  date: "2026-12-09",
  location: "Arts Quad",
  privateClue: "A small white mountain sticker on the base",
  status: "Possible match",
  reporter: "You (demo)",
  sample: true,
};

function freshData(): SavedData {
  return {
    items: [sampleLost, ...foundSamples],
    claims: [
      {
        id: "claim-demo",
        itemId: "found-thermos",
        lostReportId: "lost-demo",
        claimant: "Jordan Lee",
        email: "jordan.lee@campus.edu",
        answer: "There is a little white mountain sticker underneath.",
        status: "under_review",
        createdAt: "Today, 9:42 AM",
      },
    ],
    matches: [
      {
        id: "match-demo-1",
        itemId: "found-thermos",
        lostReportId: "lost-demo",
        score: 89,
        reasons: ["Same category (Bottle)", "Similar color (Navy blue)", "Found near Arts Quad the same day"],
        summary: "Possible match: similar color and item type; found near Arts Quad the same day.",
      },
    ],
  };
}

function loadData(): SavedData {
  try {
    const raw = localStorage.getItem("campusfind-v1");
    if (!raw) return freshData();
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "items" in parsed &&
      "claims" in parsed &&
      Array.isArray(parsed.items) &&
      Array.isArray(parsed.claims)
    ) {
      return parsed as SavedData;
    }
  } catch {
    return freshData();
  }
  return freshData();
}

function makeId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function formatDate(date: string) {
  if (!date) return "Date not provided";
  return new Date(`${date}T12:00:00`).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
  });
}

function statusLabel(status: ClaimStatus): string {
  return {
    under_review: "Claim under review",
    approved: "Ready for pickup",
    rejected: "Not approved",
    flagged: "Needs a closer look",
    returned: "Returned",
  }[status];
}

function App() {
  const [demoMode, setDemoMode] = useState(!firebaseConfigured);
  const [demoRole, setDemoRole] = useState<DemoRole>("student");
  const isDemo = !firebaseConfigured || demoMode;
  const [data, setData] = useState<SavedData>(() =>
    firebaseConfigured ? { items: [], claims: [] } : loadData(),
  );
  const [page, setPage] = useState<Page>("home");
  const [reportType, setReportType] = useState<"lost" | "found">("lost");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All items");
  const [activeLostId, setActiveLostId] = useState("lost-demo");
  const [activeFoundId, setActiveFoundId] = useState("found-thermos");
  const [notice, setNotice] = useState("");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [cloudError, setCloudError] = useState("");
  const [cloudLoading, setCloudLoading] = useState(firebaseConfigured);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!firebaseConfigured);
  const [emailVerified, setEmailVerified] = useState(false);
  const [isCoordinator, setIsCoordinator] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<MatchSuggestion[] | null>(null);
  const [matchesLoading, setMatchesLoading] = useState(false);
  const [matchingError, setMatchingError] = useState("");
  const [customMapsKey, setCustomMapsKey] = useState<string>(() => loadStoredMapsKey());
  const [focusedMapItemId, setFocusedMapItemId] = useState<string | null>(null);
  const mapsApiKey = customMapsKey || envMapsKey;

  useEffect(() => {
    if (!isDemo) return;
    try {
      localStorage.setItem("campusfind-v1", JSON.stringify(data));
    } catch {
      setStorageError("Changes could not be saved in this browser. Please check available storage.");
    }
  }, [data, isDemo]);

  useEffect(() => {
    if (!firebaseConfigured || !auth) return;
    return onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      const verified = isVerifiedAccount(user);
      setEmailVerified(verified);
      setCloudError("");
      if (!verified && !demoMode) {
        setData({ items: [], claims: [] });
        setIsCoordinator(false);
      }
    });
  }, [demoMode]);

  useEffect(() => {
    if (isDemo || !authUser || !emailVerified) return;
    let active = true;
    let loading = false;
    const syncWorkspace = async (initial = false) => {
      if (loading) return;
      loading = true;
      if (initial) setCloudLoading(true);
      try {
        const workspace = await getWorkspace();
        if (!active) return;
        setData({ items: workspace.items, claims: workspace.claims, matches: workspace.matches });
        setIsCoordinator(workspace.isCoordinator);
        setCloudError("");
      } catch (error) {
        if (active) setCloudError(errorMessage(error));
      } finally {
        if (initial && active) setCloudLoading(false);
        loading = false;
      }
    };
    void syncWorkspace(true);
    const interval = window.setInterval(() => void syncWorkspace(), 60_000);
    const handleFocus = () => void syncWorkspace();
    window.addEventListener("focus", handleFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [isDemo, authUser, emailVerified]);

  async function refreshCloudWorkspace() {
    const workspace = await getWorkspace();
    setData({ items: workspace.items, claims: workspace.claims, matches: workspace.matches });
    setIsCoordinator(workspace.isCoordinator);
  }

  const foundItems = useMemo(
    () => data.items.filter((item) => item.type === "found"),
    [data.items],
  );
  const availableItems = foundItems.filter(
    (item) => item.status !== "Claim under review" && item.status !== "Ready for pickup" && item.status !== "Returned",
  );
  const activeLost = data.items.find((item) => item.id === activeLostId && item.type === "lost");
  const activeFound = foundItems.find((item) => item.id === activeFoundId);
  const openPage = (next: Page) => {
    setPage(next);
    setIsMenuOpen(false);
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const openReport = (type: "lost" | "found" = isDemo && demoRole === "finder" ? "found" : "lost") => {
    setReportType(type);
    openPage("report");
  };

  function enterDemoMode() {
    setDemoMode(true);
    setDemoRole("student");
    setCloudError("");
    setCloudLoading(false);
    setData(loadData());
    setPage("home");
  }

  function exitDemoMode() {
    setDemoMode(false);
    setPage("home");
    if (!isVerifiedAccount(authUser)) {
      setData({ items: [], claims: [] });
      setIsCoordinator(false);
    }
  }

  function resetDemoWorkspace() {
    const fresh = freshData();
    setData(fresh);
    setActiveLostId("lost-demo");
    setActiveFoundId("found-thermos");
    setNotice("Demo workspace reset to sample campus reports.");
  }

  function switchDemoRole(nextRole: DemoRole) {
    setDemoRole(nextRole);
    if (nextRole === "administrator") openPage("admin");
    else if (page === "admin") openPage("home");
  }

  async function submitReport(report: Omit<CampusItem, "id" | "status" | "reporter" | "sample">) {
    if (!isDemo) {
      const { id } = await createRemoteReport(report);
      setNotice(`Your ${report.type} report is saved. Reference: ${id.toUpperCase()}`);
      setCloudError("");
      if (report.type === "lost") {
        setActiveLostId(id);
        setRemoteSuggestions([]);
        setMatchingError("");
        setMatchesLoading(true);
        setPage("matches");
      } else {
        setPage("track");
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      try {
        await refreshCloudWorkspace();
      } catch (error) {
        setCloudError(errorMessage(error));
      }
      if (report.type === "lost") {
        try {
          setRemoteSuggestions(await getRemoteMatches(id));
          await refreshCloudWorkspace();
        } catch (error) {
          setMatchingError(errorMessage(error));
          setRemoteSuggestions([]);
        } finally {
          setMatchesLoading(false);
        }
      } else {
        try {
          const result = await matchRemoteFoundItem(id);
          setNotice(
            result.reviewPending
              ? "Found report saved and visible to all users in Find Hub (marked for coordinator polish)."
              : result.suggestionsCreated
              ? `Found report saved. ${result.suggestionsCreated} possible match suggestion${result.suggestionsCreated === 1 ? "" : "s"} were saved privately for item owners. No email notification is sent.`
              : "Found report saved. No likely matches were identified yet; it remains available for future searches. No email notification is sent.",
          );
        } catch (error) {
          setCloudError(errorMessage(error));
        }
      }
      return;
    }
    const newItem: CampusItem = {
      ...report,
      id: makeId(report.type),
      status: report.type === "lost" && availableItems.length > 0 ? "Possible match" : "Reported",
      reporter: demoRole === "finder" ? "You (Finder)" : "You",
      sample: false,
    };
    const generatedMatches: MatchSuggestion[] =
      newItem.type === "lost"
        ? availableItems
            .map((found) => {
              const overlap = matchScore(newItem, found);
              return {
                id: makeId("match"),
                itemId: found.id,
                lostReportId: newItem.id,
                score: overlap.score,
                reasons: overlap.reasons,
                summary: `Possible match: ${overlap.reasons.join("; ")}.`,
              };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
        : [];
    setData((current) => ({
      ...current,
      items: [newItem, ...current.items],
      matches: [...generatedMatches, ...(current.matches || [])],
    }));
    setNotice(`Your ${report.type} report is saved. Reference: ${newItem.id.toUpperCase()}`);
    if (newItem.type === "lost") {
      setActiveLostId(newItem.id);
      setRemoteSuggestions(null);
      setPage("matches");
    } else {
      setPage("track");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startClaim(item: CampusItem, lostReportId = activeLostId) {
    setActiveFoundId(item.id);
    setActiveLostId(lostReportId);
    setPage("claim");
    setNotice("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function claimItem(item: CampusItem) {
    if (!isDemo) {
      const lost =
        data.items.find((entry) => entry.id === activeLostId && entry.type === "lost" && entry.reporter === "You") ||
        data.items.find((entry) => entry.type === "lost" && entry.reporter === "You");
      if (!lost) {
        setNotice("First report the item you lost. We’ll use that report to make a private claim.");
        openReport("lost");
        return;
      }
      startClaim(item, lost.id);
      return;
    }
    const demoLost =
      data.items.find((entry) => entry.id === activeLostId && entry.type === "lost") ||
      data.items.find((entry) => entry.type === "lost");
    if (!demoLost) {
      setNotice("First report the item you lost so we can match and verify your claim.");
      openReport("lost");
      return;
    }
    startClaim(item, demoLost.id);
  }

  async function submitClaim(claim: Omit<Claim, "id" | "status" | "createdAt">) {
    if (!isDemo) {
      await createRemoteClaim(claim);
      await refreshCloudWorkspace();
      setNotice("Your claim is with the campus coordinator. Your private answer stays hidden from public listings.");
      setPage("track");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const newClaim: Claim = {
      ...claim,
      id: makeId("claim"),
      status: "under_review",
      createdAt: "Just now",
    };
    setData((current) => ({
      items: current.items.map((item) =>
        item.id === claim.itemId || item.id === claim.lostReportId
          ? { ...item, status: "Claim under review" }
          : item,
      ),
      claims: [newClaim, ...current.claims],
    }));
    setNotice("Your claim is with the campus coordinator. Your private answer stays hidden from public listings.");
    setPage("track");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function updateClaim(id: string, status: ClaimStatus) {
    if (!isDemo) {
      await reviewRemoteClaim(id, status);
      await refreshCloudWorkspace();
      return;
    }
    setData((current) => ({
      ...current,
      claims: current.claims.map((claim) =>
        claim.id === id
          ? {
              ...claim,
              status,
              handoverCode:
                status === "approved"
                  ? Math.random().toString(36).slice(2, 8).toUpperCase()
                  : status === "returned"
                    ? undefined
                    : claim.handoverCode,
            }
          : claim,
      ),
      items: current.items.map((item) => {
        const claim = current.claims.find((entry) => entry.id === id);
        if (!claim || (item.id !== claim.itemId && item.id !== claim.lostReportId)) return item;
        const nextStatus: ItemStatus =
          status === "approved"
            ? "Ready for pickup"
            : status === "returned"
              ? "Returned"
              : status === "under_review" || status === "flagged"
                ? "Claim under review"
                : "Possible match";
        return { ...item, status: nextStatus };
      }),
    }));
  }

  async function updateItemStatus(itemId: string, status: ItemStatus) {
    if (!isDemo) {
      await updateRemoteItemStatus(itemId, status);
      await refreshCloudWorkspace();
      return;
    }
    setData((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === itemId ? { ...item, status } : item)),
    }));
  }

  async function reviewFoundReport(id: string, fields: { title: string; category: string; color: string; description: string }) {
    if (isDemo) return;
    await reviewRemoteFoundReport(id, fields);
    await refreshCloudWorkspace();
    setNotice("AI draft reviewed and published. The listing is now available for item matching.");
    try {
      const result = await matchRemoteFoundItem(id);
      if (result.suggestionsCreated > 0) {
        setNotice(`AI draft reviewed. ${result.suggestionsCreated} possible match suggestion${result.suggestionsCreated === 1 ? "" : "s"} were shared privately with item owners.`);
      }
      await refreshCloudWorkspace();
    } catch (matchingError) {
      setCloudError(`The report was reviewed, but matching could not run: ${errorMessage(matchingError)}`);
    }
  }

  async function confirmReturn(claimId: string, code: string): Promise<boolean> {
    if (!isDemo) {
      try {
        await confirmRemoteReturn(claimId, code.trim());
        await refreshCloudWorkspace();
        setNotice("Return confirmed. Thanks for helping reunite this item with its owner.");
        return true;
      } catch (error) {
        setCloudError(errorMessage(error));
        return false;
      }
    }
    const claim = data.claims.find((entry) => entry.id === claimId);
    if (claim?.status !== "approved" || !claim.handoverCode || claim.handoverCode !== code.trim().toUpperCase()) {
      return false;
    }
    void updateClaim(claimId, "returned");
    setNotice("Return confirmed. Thanks for helping reunite this item with its owner.");
    return true;
  }

  const categories = ["All items", ...Array.from(new Set(availableItems.map((item) => item.category)))];
  const visibleItems = availableItems.filter((item) => {
    const matchesText = `${item.title} ${item.category} ${item.color} ${item.location}`
      .toLowerCase()
      .includes(search.toLowerCase());
    return matchesText && (category === "All items" || item.category === category);
  });

  if (!isDemo && !authReady) {
    return <main className="auth-page"><div className="auth-card"><span className="spinner spinner-dark" /> Connecting securely…</div></main>;
  }
  if (!isDemo && (!authUser || !emailVerified)) {
    return (
      <AuthGate
        user={authUser}
        onVerified={() => {
          setEmailVerified(true);
          setAuthUser(auth?.currentUser || null);
        }}
        onEnterDemo={enterDemoMode}
      />
    );
  }

  const canAccessAdmin = isDemo ? demoRole === "administrator" : isCoordinator;

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="nav-wrap">
          <button className="brand" onClick={() => openPage("home")} aria-label="CampusFind home">
            <span className="brand-mark"><Compass size={21} strokeWidth={2.2} /></span>
            <span>campus<span className="brand-accent">find</span></span>
          </button>
          <button
            className="mobile-menu-button"
            aria-label={isMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={isMenuOpen}
            onClick={() => setIsMenuOpen((open) => !open)}
          >
            {isMenuOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
          <nav className={`main-nav ${isMenuOpen ? "nav-open" : ""}`} aria-label="Main navigation">
            <button className={page === "home" ? "nav-link active" : "nav-link"} onClick={() => openPage("home")}>Home</button>
            <button className={page === "browse" ? "nav-link active" : "nav-link"} onClick={() => openPage("browse")}>Find Hub</button>
            <button className={page === "track" ? "nav-link active" : "nav-link"} onClick={() => openPage("track")}>My reports</button>
            <button className={page === "pickup" ? "nav-link active" : "nav-link"} onClick={() => openPage("pickup")}>Pickup</button>
            {canAccessAdmin && <button className={page === "admin" ? "nav-link active" : "nav-link"} onClick={() => openPage("admin")}>
              <span className="admin-nav-dot" /> {isDemo ? "Admin dashboard" : "Coordinator"}
            </button>}
            <button className="nav-report" onClick={() => openReport()}>
              <Plus size={16} /> Report an item
            </button>
            {!isDemo && firebaseConfigured && <button className="nav-link" onClick={() => void signOutUser()}>Sign out</button>}
          </nav>
        </div>
      </header>

      {isDemo && (
        <div className="demo-role-bar">
          <div className="demo-role-wrap">
            <div className="demo-role-left">
              <span className="demo-chip">DEMO MODE</span>
              <span className="demo-role-label">Testing role:</span>
              <div className="demo-role-pills" role="group" aria-label="Demo role selector">
                {(["student", "finder", "administrator"] as const).map((role) => (
                  <button
                    key={role}
                    type="button"
                    className={demoRole === role ? "demo-role-pill active" : "demo-role-pill"}
                    onClick={() => switchDemoRole(role)}
                  >
                    {role === "student" ? "Student" : role === "finder" ? "Finder" : "Administrator"}
                  </button>
                ))}
              </div>
            </div>
            <div className="demo-role-actions">
              <button type="button" className="demo-role-action" onClick={resetDemoWorkspace}>Reset demo</button>
              {firebaseConfigured && (
                <button type="button" className="demo-role-action primary" onClick={exitDemoMode}>Sign in with Firebase</button>
              )}
            </div>
          </div>
        </div>
      )}

      <main>
        {notice && (
          <div className="toast" role="status">
            <CheckCircle2 size={18} />
            <span>{notice}</span>
            <button aria-label="Dismiss message" onClick={() => setNotice("")}><X size={16} /></button>
          </div>
        )}
        {storageError && <div className="storage-warning" role="alert">{storageError}</div>}
        {cloudError && <div className="storage-warning" role="alert">{cloudError}<button className="notice-dismiss" onClick={() => setCloudError("")}>Dismiss</button></div>}
        {!isDemo && cloudLoading && <div className="cloud-loading" role="status"><span className="spinner spinner-dark" /> Syncing your reports securely…</div>}
        {page === "home" && (
          <HomePage
            items={visibleItems.slice(0, 4)}
            search={search}
            category={category}
            categories={categories}
            setSearch={setSearch}
            setCategory={setCategory}
            onReport={openReport}
            onBrowse={() => openPage("browse")}
            onClaim={claimItem}
            onViewOnMap={(item) => {
              setFocusedMapItemId(item.id);
              openPage("browse");
            }}
            onHowItWorks={() => document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth" })}
            isDemo={isDemo}
            totalFoundCount={availableItems.length}
          />
        )}
        {page === "browse" && (
          <BrowsePage
            items={visibleItems}
            search={search}
            category={category}
            categories={categories}
            setSearch={setSearch}
            setCategory={setCategory}
            onClaim={claimItem}
            onReport={() => openReport()}
            isDemo={isDemo}
            mapsApiKey={mapsApiKey}
            onSaveMapsKey={(nextKey) => {
              saveStoredMapsKey(nextKey);
              setCustomMapsKey(nextKey);
            }}
            focusedItemId={focusedMapItemId}
            onFocusMapItem={(id) => setFocusedMapItemId(id)}
          />
        )}
        {page === "report" && <ReportPage initialType={reportType} onSubmit={submitReport} onCancel={() => openPage("home")} isDemo={isDemo} mapsApiKey={mapsApiKey} />}
        {page === "matches" && activeLost && (
          <MatchesPage
            lost={activeLost}
            items={availableItems}
            suggestions={remoteSuggestions}
            loading={matchesLoading}
            error={matchingError}
            isDemo={isDemo}
            onClaim={(item) => startClaim(item, activeLost.id)}
            onBack={() => openPage("home")}
          />
        )}
        {page === "matches" && !activeLost && !isDemo && <div className="cloud-loading"><span className="spinner spinner-dark" /> Loading your report…</div>}
        {page === "claim" && activeFound && activeLost && (
          <ClaimPage
            item={activeFound}
            lost={activeLost}
            hasPrivateClue={Boolean(activeLost.privateClue || activeFound.marks)}
            onSubmit={submitClaim}
            defaultName={isDemo ? (demoRole === "finder" ? "Sam Rivera" : "Jordan Lee") : (authUser?.displayName || "")}
            defaultEmail={isDemo ? (demoRole === "finder" ? "sam.rivera@campus.edu" : "jordan.lee@campus.edu") : (authUser?.email || "")}
            isDemo={isDemo}
            onBack={() => openPage("browse")}
          />
        )}
        {page === "track" && (
          <TrackPage
            data={data}
            onCodeSubmit={confirmReturn}
            onReport={() => openReport()}
            onMatch={(item, lostId) => startClaim(item, lostId)}
            onViewMatchDetails={(lostId) => {
              setActiveLostId(lostId);
              setRemoteSuggestions(null);
              openPage("matches");
            }}
            onOpenPickup={() => openPage("pickup")}
            profileEmail={authUser?.email || authUser?.phoneNumber}
            isDemo={isDemo}
            demoRole={demoRole}
          />
        )}
        {page === "pickup" && (
          <PickupPage
            data={data}
            isDemo={isDemo}
            demoRole={demoRole}
            isCoordinator={isCoordinator}
            onCodeSubmit={confirmReturn}
            onBack={() => openPage("track")}
          />
        )}
        {page === "admin" && canAccessAdmin && (
          <AdminPage
            data={data}
            onUpdate={updateClaim}
            onStatusChange={updateItemStatus}
            onReviewReport={reviewFoundReport}
            onOpenPickup={() => openPage("pickup")}
            isDemo={isDemo}
          />
        )}
      </main>
      <footer className="site-footer">
        <div className="footer-inner">
          <button className="footer-brand" onClick={() => openPage("home")}><Compass size={17} /> campusfind</button>
          <span>A little kindness goes a long way.</span>
          <span className="footer-demo"><span className="demo-pulse" /> {!isDemo ? "Shared Firebase workspace · verified accounts" : "Demo experience · data stays in this browser"}</span>
        </div>
      </footer>
    </div>
  );
}

export default App;

function PageIntro({
  eyebrow,
  title,
  description,
  back,
}: {
  eyebrow: string;
  title: string;
  description: string;
  back?: () => void;
}) {
  return (
    <div className="page-intro">
      {back && <button className="back-link" onClick={back}><ArrowLeft size={16} /> Back</button>}
      <div className="eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  );
}

function HomePage({
  items,
  search,
  category,
  categories,
  setSearch,
  setCategory,
  onReport,
  onBrowse,
  onClaim,
  onViewOnMap,
  onHowItWorks,
  isDemo,
  totalFoundCount,
}: {
  items: CampusItem[];
  search: string;
  category: string;
  categories: string[];
  setSearch: (value: string) => void;
  setCategory: (value: string) => void;
  onReport: (type: "lost" | "found") => void;
  onBrowse: () => void;
  onClaim: (item: CampusItem) => void;
  onViewOnMap: (item: CampusItem) => void;
  onHowItWorks: () => void;
  isDemo: boolean;
  totalFoundCount: number;
}) {
  return (
    <>
      <section className="hero">
        <div className="hero-inner">
          <div className="hero-copy">
            <div className="eyebrow hero-eyebrow"><span className="eyebrow-line" /> A kinder campus starts here</div>
            <h1>Lost something on campus?<br /><em>Let’s find it.</em></h1>
            <p className="hero-lede">A favorite hoodie, your everyday keys, the notebook full of ideas. We’ll help bring what matters back to you.</p>
            <div className="hero-actions">
              <button className="button button-primary" onClick={() => onReport("lost")}>Report a lost item <ArrowUpRight size={17} /></button>
              <button className="button button-secondary" onClick={() => onReport("found")}><Heart size={16} /> Report a found item</button>
            </div>
            <div className="hero-trust"><ShieldCheck size={16} /><span>Private clues stay private. Always.</span></div>
          </div>
          <div className="hero-art" aria-label="Illustration of a found notebook and campus map">
            <div className="art-glow" />
            <div className="map-path path-one" />
            <div className="map-path path-two" />
            <div className="map-pin pin-one"><MapPin size={18} fill="currentColor" /></div>
            <div className="map-pin pin-two"><MapPin size={16} fill="currentColor" /></div>
            <div className="campus-card card-back"><span className="card-kicker">FOUND NEAR</span><strong>Morrow Library</strong><small>Yesterday · 2:14 pm</small></div>
            <div className="campus-card item-illustration">
              <div className="notebook-art"><BookOpen size={54} strokeWidth={1.4} /><span className="notebook-spark">✦</span></div>
              <span className="card-kicker">SOMEONE FOUND</span><strong>A little bit of your story</strong>
            </div>
            <div className="floating-note"><span className="note-icon"><Heart size={15} fill="currentColor" /></span><span><b>Kindness found.</b><small>One good deed at a time</small></span></div>
            <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
          </div>
        </div>
        <div className="hero-bottom">
          <div><span className="hero-stat-number">{isDemo ? <>1,240<span>+</span></> : totalFoundCount}</span><span className="hero-stat-label">{isDemo ? "sample reunions · demo" : "available found items"}</span></div>
          <div className="hero-stat-separator" />
          <div><span className="hero-stat-number">{isDemo ? <>100<span>%</span></> : "Private"}</span><span className="hero-stat-label">{isDemo ? "private ownership clues" : "ownership details stay private"}</span></div>
          <button className="hero-scroll" onClick={onHowItWorks}>See how it works <ArrowDownRight size={16} /></button>
        </div>
      </section>

      <section className="section found-section">
        <div className="section-heading">
          <div><div className="eyebrow">Good things are waiting</div><h2>Recently found around campus</h2><p>Could one of these be yours?</p></div>
          <button className="text-button" onClick={onBrowse}>See all found items <ArrowRight size={16} /></button>
        </div>
        <ItemFilters search={search} category={category} categories={categories} setSearch={setSearch} setCategory={setCategory} compact />
        {items.length > 0 ? (
          <div className="items-grid home-items">
            {items.map((item, index) => <ItemCard key={item.id} item={item} index={index} onClaim={onClaim} onViewOnMap={onViewOnMap} />)}
          </div>
        ) : <EmptyState title="No items found just yet" text="Try another search, or browse all recent reports." action="Browse found items" onClick={onBrowse} />}
        <div className="demo-caption"><Sparkles size={14} />{isDemo ? "Sample listings and AI matching are simulated demo data." : "Shared campus listings · Gemini match suggestions require coordinator review."}</div>
      </section>

      <section className="how-section" id="how-it-works">
        <div className="how-heading"><div className="eyebrow">Thoughtful by design</div><h2>From “oh no” to “found it.”</h2><p>A few small steps, with your privacy and peace of mind at the center.</p></div>
        <div className="steps-grid">
          <StepCard number="01" icon={<Tag size={20} />} title="Tell us what’s missing" text="Share the basics. A private detail helps us check that an item really belongs to you." />
          <StepCard number="02" icon={<Sparkles size={20} />} title="We look for a match" text={isDemo ? "Our demo matching assistant compares descriptions, dates, colors, and campus spots." : "Gemini suggests matches using item photos and details; it never confirms ownership."} />
          <StepCard number="03" icon={<PackageCheck size={20} />} title="Make a safe return" text="A campus coordinator reviews claims and helps arrange a simple, safe handover." />
        </div>
        <div className="privacy-ribbon"><ShieldCheck size={21} /><span><b>Your clues are for your eyes only.</b> They’re never shown on public item listings.</span><ArrowRight size={17} /></div>
      </section>
    </>
  );
}

function StepCard({ number, icon, title, text }: { number: string; icon: React.ReactNode; title: string; text: string }) {
  return <article className="step-card"><div className="step-top"><span className="step-number">{number}</span><span className="step-icon">{icon}</span></div><h3>{title}</h3><p>{text}</p></article>;
}

function ItemFilters({
  search,
  category,
  categories,
  setSearch,
  setCategory,
  compact = false,
}: {
  search: string;
  category: string;
  categories: string[];
  setSearch: (value: string) => void;
  setCategory: (value: string) => void;
  compact?: boolean;
}) {
  return (
    <div className={`item-filters ${compact ? "filters-compact" : ""}`}>
      <label className="search-field"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by item, color, or place..." aria-label="Search found items" /></label>
      <label className="select-field"><span className="sr-only">Filter by category</span><select value={category} onChange={(event) => setCategory(event.target.value)}>{categories.map((option) => <option key={option}>{option}</option>)}</select><ChevronDown size={16} /></label>
    </div>
  );
}

const itemIcons = [BookOpen, KeyRound, Laptop, Heart, PackageCheck];

function ItemCard({
  item,
  index,
  onClaim,
  onViewOnMap,
}: {
  item: CampusItem;
  index: number;
  onClaim: (item: CampusItem) => void;
  onViewOnMap?: (item: CampusItem) => void;
}) {
  const Icon = itemIcons[index % itemIcons.length];
  const statusText = item.status === "Needs review" ? "AI draft · review needed" : item.status === "Possible match" ? "Possible match" : "Recently found";
  return (
    <article className="item-card">
      <div className={`item-image item-image-${index % 5}`}>
        <span className={`item-status ${item.status === "Needs review" ? "item-status-review" : ""}`}><span className="status-dot" />{statusText}</span>
        <Icon size={48} strokeWidth={1.35} />
        <span className="image-date">{formatDate(item.date)}</span>
      </div>
      <div className="item-card-content">
        <div className="item-meta">{item.category}<span>·</span>{item.color}</div>
        <h3>{item.title}</h3>
        <p className="item-location"><MapPin size={14} /> {item.location}</p>
        <div className="item-card-actions">
          <button className="item-action" onClick={() => onClaim(item)}>This could be mine <ArrowRight size={15} /></button>
          {onViewOnMap && (item.approxGeo || item.geo) && (
            <button type="button" className="item-map-button" onClick={() => onViewOnMap(item)}>Map zone</button>
          )}
        </div>
      </div>
    </article>
  );
}

function EmptyState({ title, text, action, onClick }: { title: string; text: string; action?: string; onClick?: () => void }) {
  return <div className="empty-state"><span className="empty-icon"><Search size={23} /></span><h3>{title}</h3><p>{text}</p>{action && onClick && <button className="button button-secondary button-small" onClick={onClick}>{action}<ArrowRight size={15} /></button>}</div>;
}

function BrowsePage({
  items,
  search,
  category,
  categories,
  setSearch,
  setCategory,
  onClaim,
  onReport,
  isDemo,
  mapsApiKey,
  onSaveMapsKey,
  focusedItemId,
  onFocusMapItem,
}: {
  items: CampusItem[];
  search: string;
  category: string;
  categories: string[];
  setSearch: (value: string) => void;
  setCategory: (value: string) => void;
  onClaim: (item: CampusItem) => void;
  onReport: () => void;
  isDemo: boolean;
  mapsApiKey: string;
  onSaveMapsKey: (nextKey: string) => void;
  focusedItemId: string | null;
  onFocusMapItem: (id: string) => void;
}) {
  return (
    <section className="section page-section">
      <PageIntro eyebrow="CampusFind · Find Hub" title="Find items around campus." description="Search recent found items by name, color, or campus area. Exact pickup pins remain private until a coordinator approves a claim." />
      <FindHubMap
        items={items}
        apiKey={mapsApiKey}
        onSaveApiKey={onSaveMapsKey}
        focusedItemId={focusedItemId}
        onClaim={onClaim}
      />
      <ItemFilters search={search} category={category} categories={categories} setSearch={setSearch} setCategory={setCategory} />
      <div className="browse-count">{items.length} {items.length === 1 ? "item" : "items"} to explore <span>·</span> {isDemo ? "Demo listings" : "Shared campus reports"}</div>
      {items.length ? <div className="items-grid browse-items">{items.map((item, index) => <ItemCard key={item.id} item={item} index={index} onClaim={onClaim} onViewOnMap={(entry) => { onFocusMapItem(entry.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} />)}</div> : <EmptyState title="Nothing matches that search" text="Try a different keyword or clear the category filter." action="Report an item" onClick={onReport} />}
      <div className="demo-disclaimer"><Sparkles size={16} /><span>{isDemo ? <><b>Demo data:</b> Sample matches use a deterministic text heuristic. Uploaded photos stay in this browser and are not analyzed.</> : <><b>Shared data:</b> Reports are stored in Firebase. Gemini suggestions are unverified and coordinators make all claim decisions.</>}</span></div>
    </section>
  );
}

function ReportPage({ initialType, onSubmit, onCancel, isDemo, mapsApiKey }: { initialType: "lost" | "found"; onSubmit: (item: Omit<CampusItem, "id" | "status" | "reporter" | "sample">) => void | Promise<void>; onCancel: () => void; isDemo: boolean; mapsApiKey: string }) {
  const [type, setType] = useState<"lost" | "found">(initialType);
  const automaticFoundReport = type === "found" && !isDemo;
  const [form, setForm] = useState({ title: "", category: "", color: "", size: "", marks: "", description: "", date: new Date().toISOString().slice(0, 10), location: "", privateClue: "" });
  const [imageName, setImageName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [photo, setPhoto] = useState("");
  const [geo, setGeo] = useState<Coordinates>();
  const [locationLabel, setLocationLabel] = useState("");
  const [geoMessage, setGeoMessage] = useState("");
  const [isLocating, setIsLocating] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const update = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (automaticFoundReport && !photo) {
      setError("Upload a clear photo of the item before continuing.");
      return;
    }
    if (automaticFoundReport && !geo) {
      setError("Share your current GPS location or pick a pin on the map to report a found item.");
      return;
    }
    if (!automaticFoundReport && (!form.title.trim() || !form.category || !form.color.trim() || !form.size.trim() || !form.marks.trim() || !form.description.trim() || !form.date || !form.location)) {
      setError("Please add the item’s color, size, identifying details, and other required information.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await onSubmit({
        ...form,
        title: automaticFoundReport ? "Photo report" : form.title.trim(),
        category: automaticFoundReport ? "Other" : form.category,
        color: automaticFoundReport ? "Unclear" : form.color.trim(),
        size: automaticFoundReport ? "Not assessed from image" : form.size.trim(),
        marks: automaticFoundReport ? "" : form.marks.trim(),
        description: automaticFoundReport ? "" : form.description.trim(),
        date: automaticFoundReport ? new Date().toISOString().slice(0, 10) : form.date,
        location: automaticFoundReport ? (locationLabel || "Campus") : form.location,
        type,
        privateClue: type === "lost" ? form.privateClue.trim() : undefined,
        photo: photo || undefined,
        geo,
      });
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setLoading(false);
    }
  }

  function captureLocation() {
    if (!navigator.geolocation) {
      setGeoMessage(automaticFoundReport ? "GPS is not available in this browser. Pick a pin on the map below or enable location access." : "Location is not available in this browser. Choose a campus area instead.");
      return;
    }
    setGeoMessage("");
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const nextGeo = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          accuracyMeters: Math.round(position.coords.accuracy),
          capturedAt: new Date().toISOString(),
        };
        setGeo(nextGeo);
        setGeoMessage("One-time GPS pin saved. Exact coordinates stay private until a coordinator approves a claim.");
        setIsLocating(false);
        void reverseGeocode(nextGeo.latitude, nextGeo.longitude).then((label) => {
          if (label) setLocationLabel(label);
        });
      },
      (error) => {
        const message =
          error.code === error.PERMISSION_DENIED
            ? automaticFoundReport ? "Location permission was denied. Allow location access to report a found item." : "Location permission was denied. You can still choose a campus area manually."
            : error.code === error.TIMEOUT
              ? automaticFoundReport ? "Location took too long to load. Please try again." : "Location took too long to load. Please try again or choose a campus area."
              : automaticFoundReport ? "We couldn’t get your GPS location. Please try again." : "We couldn’t get your location. Please choose a campus area manually.";
        setGeoMessage(message);
        setIsLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  function handlePhoto(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("That photo is over 5 MB. Please choose a smaller image.");
      return;
    }
    setError("");
    setImageName(file.name);
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(objectUrl);
        setError("This photo could not be prepared. Please choose another image.");
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL("image/jpeg", 0.72);
      setPhoto(compressed);
      setImageUrl(compressed);
      URL.revokeObjectURL(objectUrl);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setError("This photo could not be opened. Please choose another image.");
    };
    image.src = objectUrl;
  }

  return (
    <section className="section page-section report-section">
      <PageIntro eyebrow={automaticFoundReport ? "Photo + current location" : "A few details are all it takes"} title={automaticFoundReport ? "Found something? We’ll draft the report." : "Let’s get it back to you."} description={automaticFoundReport ? "Upload one clear item-only photo and share your GPS pin. Gemini will draft the title, category, color, and description for coordinator review." : "Tell us a little about the item. We’ll only share what’s needed to find a match."} back={onCancel} />
      <form className="report-layout" onSubmit={handleSubmit} noValidate>
        <div className="report-main">
          <div className="form-card">
            <div className="form-card-heading"><span className="form-step">01</span><div><h2>What happened?</h2><p>We’ll help with the next steps.</p></div></div>
            <div className="choice-toggle" role="group" aria-label="Report type">
              <button type="button" className={type === "lost" ? "choice-option selected" : "choice-option"} onClick={() => setType("lost")}><Search size={17} /> I lost something</button>
              <button type="button" className={type === "found" ? "choice-option selected" : "choice-option"} onClick={() => setType("found")}><Heart size={17} /> I found something</button>
            </div>
            {automaticFoundReport ? <div className="auto-report-note"><Sparkles size={18} /><div><b>No typing required</b><span>AI will identify only visible item details. If color or category is unclear, the report will be marked for human review.</span></div></div> : <div className="form-grid">
              <label className="field field-span"><span>Item name <i>*</i></span><input value={form.title} onChange={(event) => update("title", event.target.value)} placeholder="e.g. Navy insulated water bottle" maxLength={70} /></label>
              <label className="field"><span>Category <i>*</i></span><select value={form.category} onChange={(event) => update("category", event.target.value)}><option value="">Choose a category</option>{["Accessories", "Books & stationery", "Bottle", "Clothing", "Electronics", "Keys", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label>
              <label className="field"><span>Color <i>*</i></span><input value={form.color} onChange={(event) => update("color", event.target.value)} placeholder="e.g. Navy blue" maxLength={40} /></label>
              <label className="field"><span>Size or capacity <i>*</i></span><input value={form.size} onChange={(event) => update("size", event.target.value)} placeholder="e.g. 750 ml, small, medium" maxLength={50} /></label>
              <label className="field"><span>Identifying marks <i>*</i></span><input value={form.marks} onChange={(event) => update("marks", event.target.value)} placeholder="e.g. sticker, initials, scratch, or none" maxLength={160} /><small>Kept private; don’t include sensitive personal information.</small></label>
              <label className="field field-span"><span>Description <i>*</i></span><textarea value={form.description} onChange={(event) => update("description", event.target.value)} placeholder="A few helpful details about its shape, brand, or anything noticeable..." rows={4} maxLength={500} /><small>{form.description.length}/500 characters</small></label>
              <label className="field"><span>{type === "lost" ? "When did you last have it?" : "When did you find it?"} <i>*</i></span><input type="date" value={form.date} onChange={(event) => update("date", event.target.value)} /></label>
              <label className="field"><span>Campus area <i>*</i></span><select value={form.location} onChange={(event) => update("location", event.target.value)}><option value="">Choose an area</option>{["Arts Quad", "Morrow Library", "Student Union", "North Science Hall", "West Gate Café", "Residence Halls", "Other campus area"].map((place) => <option key={place}>{place}</option>)}</select></label>
            </div>}
            <div className="location-capture">
              <div><b>{type === "found" ? "Current GPS location" : "Pin where you last had it"}</b><small>{automaticFoundReport ? "Required · exact pin is private and only shared after coordinator approval." : "Optional one-time location capture. No live tracking."}</small></div>
              <button type="button" className="button button-secondary button-small" onClick={captureLocation} disabled={isLocating}>{isLocating ? <><span className="spinner spinner-dark" /> Locating…</> : <><MapPin size={14} /> Use my current location</>}</button>
              {geo && <span className="location-coordinate">Pin saved · ±{geo.accuracyMeters} m accuracy{locationLabel ? ` · ${locationLabel}` : ""}</span>}
              {geoMessage && <span className={geo ? "location-message success" : "location-message"} role="status">{geoMessage}</span>}
              <MapLocationPicker
                apiKey={mapsApiKey}
                geo={geo}
                onChangeGeo={(nextGeo) => {
                  setGeo(nextGeo);
                  setGeoMessage("Map pin saved. Exact coordinates stay private until a coordinator approves a claim.");
                }}
                onResolvedPlace={(label) => setLocationLabel(label)}
              />
            </div>
          </div>
          <div className="form-card">
            <div className="form-card-heading"><span className="form-step">02</span><div><h2>{automaticFoundReport ? "Item photo" : <>Add a photo <span className="optional">(optional)</span></>}</h2><p>{automaticFoundReport ? "Required · use a clear photo of the item only." : "A picture can help us spot similar items."}</p></div></div>
            <label className={`upload-zone ${imageUrl ? "has-upload" : ""}`}>
              {imageUrl ? <img src={imageUrl} alt="Preview of uploaded item" /> : <span className="upload-icon"><Upload size={19} /></span>}
              <span className="upload-text"><b>{imageName || (automaticFoundReport ? "Choose a clear item photo" : "Choose a photo or drop it here")}</b><small>JPG, PNG, or WebP · up to 5 MB</small></span>
              <span className="upload-button">{imageUrl ? "Change photo" : "Browse files"}</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => handlePhoto(event.target.files?.[0])} />
            </label>
            <div className="upload-disclaimer"><ShieldCheck size={14} />{isDemo ? "Photos are resized and stored in this browser; this demo does not perform image analysis. Upload item-only photos; avoid faces, IDs, or personal documents." : "Photos are stored privately. Gemini may compare item photos as a suggestion; coordinators make all final decisions. Upload item-only photos; avoid faces, IDs, or personal documents."}</div>
          </div>
          {type === "lost" && (
            <div className="form-card private-card">
              <div className="form-card-heading"><span className="private-icon"><ShieldCheck size={19} /></span><div><h2>A private ownership clue</h2><p>This is never shown in public listings or to the finder.</p></div></div>
              <label className="field"><span>What detail could prove it belongs to you? <span className="optional">(optional)</span></span><textarea value={form.privateClue} onChange={(event) => update("privateClue", event.target.value)} placeholder="For example, a small sticker underneath or a name written inside..." rows={3} maxLength={240} /><small>Only you and the campus coordinator can see this.</small></label>
            </div>
          )}
          {error && <div className="form-error" role="alert"><X size={16} />{error}</div>}
          <div className="form-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button><button type="submit" className="button button-primary" disabled={loading}>{loading ? <><span className="spinner" /> {automaticFoundReport ? "Creating AI report…" : "Saving report…"}</> : <>{automaticFoundReport ? "Create AI found report" : `Submit ${type} report`} <ArrowRight size={16} /></>}</button></div>
        </div>
        <aside className="report-aside">
          <div className="aside-card">
            <span className="aside-icon"><Sparkles size={18} /></span><div className="eyebrow">Your report, thoughtfully matched</div><h3>Small details make a big difference.</h3><p>{isDemo ? "Our simulated matching assistant compares descriptions, categories, colors, dates, and campus areas. A person always makes the final call." : "Gemini suggests possible matches using item details and photos. Suggestions are not verified facts, and a coordinator always makes the final call."}</p>
            <ul><li><Check size={14} /> Public listings stay general</li><li><Check size={14} /> Private clues stay private</li><li><Check size={14} /> Coordinators review uncertain claims</li></ul>
            <div className="aside-demo"><span className="demo-pulse" /> {isDemo ? "Simulation only · no live AI connection" : "Human review required · AI suggestions only"}</div>
          </div>
          <div className="aside-help"><Heart size={17} /><span>Found something? Thank you for looking out for your campus community.</span></div>
        </aside>
      </form>
    </section>
  );
}

function matchScore(lost: CampusItem, found: CampusItem) {
  let score = 35;
  const reasons: string[] = [];
  const ignoredWords = new Set(["item", "found", "with", "inside", "front", "under", "small", "good", "condition", "clean"]);
  const words = (value: string) =>
    new Set((value.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter((word) => !ignoredWords.has(word)));
  const lostWords = words(`${lost.title} ${lost.description || ""}`);
  const foundWords = words(`${found.title} ${found.description || ""}`);
  if ([...lostWords].some((word) => foundWords.has(word))) {
    score += 10;
    reasons.push("similar item description");
  }
  if (lost.category.toLowerCase() === found.category.toLowerCase()) {
    score += 30;
    reasons.push("same item category");
  }
  if (lost.size && found.size && lost.size.trim().toLowerCase() === found.size.trim().toLowerCase()) {
    score += 8;
    reasons.push("similar size");
  }
  if (lost.color.toLowerCase().split(" ").some((word) => word.length > 2 && found.color.toLowerCase().includes(word))) {
    score += 20;
    reasons.push("similar color");
  }
  if (lost.location === found.location) {
    score += 12;
    reasons.push(`found near ${found.location}`);
  }
  const gap = Math.abs(new Date(lost.date).getTime() - new Date(found.date).getTime()) / 86400000;
  if (Number.isFinite(gap) && gap <= 3) {
    score += 8;
    reasons.push("reported around the same time");
  }
  return { score: Math.min(score, 96), reasons: reasons.length ? reasons : ["some details may be worth checking"] };
}

function MatchesPage({ lost, items, suggestions, loading, error, isDemo, onClaim, onBack }: { lost: CampusItem; items: CampusItem[]; suggestions: MatchSuggestion[] | null; loading: boolean; error: string; isDemo: boolean; onClaim: (item: CampusItem) => void; onBack: () => void }) {
  const matches = suggestions
    ? suggestions
        .map((suggestion) => {
          const item = items.find((entry) => entry.id === suggestion.itemId);
          return item ? { item, score: suggestion.score, reasons: suggestion.reasons, summary: suggestion.summary } : null;
        })
        .filter((match): match is NonNullable<typeof match> => match !== null)
    : items
        .map((item) => {
          const overlap = matchScore(lost, item);
          return {
            item,
            ...overlap,
            summary: `Possible match: ${overlap.reasons.join("; ")}.`,
          };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
  const liveSuggestions = suggestions !== null && !isDemo;
  return (
    <section className="section page-section">
      <PageIntro eyebrow={liveSuggestions ? "Gemini matching assistant" : "Matching assistant · simulated demo"} title="A few promising possibilities." description={`We compared details from “${lost.title}” with recent found items. These scores are estimates—not confirmed matches.`} back={onBack} />
      <div className="match-notice"><Sparkles size={18} /><div><b>Suggestions, not certainty.</b><span>{liveSuggestions ? "Gemini compares item details and photos where available. A coordinator reviews any claim before a return." : "Our simulated demo compares descriptions, colors, dates, and campus areas. An administrator reviews any claim before a return."}</span></div><span className="demo-chip">{liveSuggestions ? "AI SUGGESTION" : "DEMO AI"}</span></div>
      {loading ? <div className="cloud-loading"><span className="spinner spinner-dark" /> Comparing reports…</div> : matches.length > 0 ? (
        <div className="match-list">{matches.map(({ item, score, reasons, summary }, index) => (
          <article className="match-card" key={item.id}>
            <div className={`match-art item-image-${index % 5}`}>{index % 2 ? <KeyRound size={39} /> : <PackageCheck size={41} />}</div>
            <div className="match-copy"><div className="match-kicker">POSSIBLE MATCH {index === 0 && <span className="best-match"><Sparkles size={12} /> Closest fit</span>}</div><h2>{item.title}</h2><p>{item.category} <span>·</span> {item.color}</p>{summary && <p className="match-explanation">“{summary}”</p>}<div className="match-reasons">{reasons.map((reason) => <span key={reason}><CheckCircle2 size={13} />{reason}</span>)}</div><div className="match-location"><MapPin size={14} />{item.location} <span>·</span> {formatDate(item.date)}</div></div>
            <div className="match-score"><div className="score-ring" style={{ "--score": `${score}%` } as React.CSSProperties}><span>{score}<small>%</small></span></div><small>estimated match</small><button className="button button-primary button-small" onClick={() => onClaim(item)}>Check this match <ArrowRight size={14} /></button></div>
          </article>
        ))}</div>
      ) : error ? <EmptyState title="We couldn’t assess possible matches" text={`${error} Your report is saved, and you can still browse found items.`} /> : <EmptyState title="No possible matches yet" text="We’ll keep your report in your activity. Check back as new items are added." />}
      <p className="match-privacy"><ShieldCheck size={15} /> Private ownership clues are not part of the match score and are never shown here.</p>
    </section>
  );
}

function ClaimPage({ item, lost, hasPrivateClue, onSubmit, onBack, defaultName, defaultEmail, isDemo }: { item: CampusItem; lost: CampusItem; hasPrivateClue: boolean; onSubmit: (claim: Omit<Claim, "id" | "status" | "createdAt">) => void | Promise<void>; onBack: () => void; defaultName: string; defaultEmail: string; isDemo: boolean }) {
  const [answer, setAnswer] = useState("");
  const [contextAnswer, setContextAnswer] = useState("");
  const [name, setName] = useState(defaultName || (isDemo ? "Jordan Lee" : ""));
  const [email, setEmail] = useState(defaultEmail || (isDemo ? "jordan.lee@campus.edu" : ""));
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const combinedAnswer = contextAnswer.trim()
      ? `${answer.trim()} · Context: ${contextAnswer.trim()}`.slice(0, 240)
      : answer.trim();
    if (!answer.trim() || !name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Add your name, a valid campus email, and an ownership detail to continue.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await onSubmit({ itemId: item.id, lostReportId: lost.id, claimant: name.trim(), email: email.trim(), answer: combinedAnswer });
    } catch (submitError) {
      setError(errorMessage(submitError));
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="section page-section narrow-section">
      <PageIntro eyebrow="Private ownership check" title="Let’s make sure it’s yours." description="Your answers go only to an administrator for private comparison. Correct clues are never shown publicly." back={onBack} />
      <div className="claim-item-summary"><span className="claim-item-icon"><PackageCheck size={24} /></span><span><small>POSSIBLE MATCH</small><b>{item.title}</b><small>{item.category} · {item.location}</small></span>{isDemo && <span className="demo-chip">DEMO</span>}</div>
      <form className="claim-form" onSubmit={submit} noValidate>
        <div className="claim-step"><span>1</span><div><h2>Answer private ownership verification</h2><p>{hasPrivateClue ? "The original report includes a private identifying clue (such as a sticker, scratch, engraving, or keychain). Share what distinguishes your item without seeing the saved clue." : "We won’t show any private details saved with the report. Describe a mark, sticker, contents, or unique feature."}</p></div></div>
        <label className="field"><span>Identifying mark, sticker, or inside detail <i>*</i></span><textarea rows={3} maxLength={180} value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Describe a sticker, engraving, scratch, contents, or unique mark..." /></label>
        <label className="field claim-extra-field"><span>Where or when you last had it <span className="optional">(optional)</span></span><input maxLength={80} value={contextAnswer} onChange={(event) => setContextAnswer(event.target.value)} placeholder="e.g. Left on the 2nd floor table near the window" /></label>
        <div className="claim-step claim-step-contact"><span>2</span><div><h2>How can we reach you?</h2><p>We’ll use your campus email to share safe pickup instructions.</p></div></div>
        <div className="form-grid"><label className="field"><span>Your name <i>*</i></span><input value={name} onChange={(event) => setName(event.target.value)} /></label>        <label className="field"><span>Campus email <i>*</i></span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={!isDemo && Boolean(defaultEmail)} /></label></div>
        <div className="claim-review-note"><ShieldCheck size={17} /><span>Claims are reviewed by a campus coordinator. AI suggestions never approve a claim automatically.</span></div>
        {error && <div className="form-error" role="alert"><X size={16} />{error}</div>}
        <div className="form-actions"><button type="button" className="button button-quiet" onClick={onBack}>Cancel</button><button type="submit" className="button button-primary" disabled={loading}>{loading ? <><span className="spinner" /> Sending…</> : <>Send for review <ArrowRight size={16} /></>}</button></div>
      </form>
    </section>
  );
}

function TrackPage({ data, onCodeSubmit, onReport, onMatch, onViewMatchDetails, onOpenPickup, profileEmail, isDemo, demoRole }: { data: SavedData; onCodeSubmit: (claimId: string, code: string) => Promise<boolean>; onReport: () => void; onMatch: (item: CampusItem, lostReportId: string) => void; onViewMatchDetails: (lostReportId: string) => void; onOpenPickup: () => void; profileEmail?: string | null; isDemo: boolean; demoRole: DemoRole }) {
  const myReports = data.items.filter((item) => item.reporter.startsWith("You") || item.id === "lost-demo");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const claims = data.claims;
  const possibleMatches = (data.matches || []).flatMap((match) => {
    const item = data.items.find((entry) => entry.id === match.itemId && entry.type === "found");
    const lost = data.items.find((entry) => entry.id === match.lostReportId && entry.type === "lost");
    if (!item || !lost || ["Claim under review", "Ready for pickup", "Returned"].includes(item.status)) return [];
    return [{ ...match, item, lost }];
  });
  const demoIdentity =
    demoRole === "finder"
      ? { initials: "SR", title: "Sam Rivera (Finder)", subtitle: "Demo finder role · sam.rivera@campus.edu" }
      : demoRole === "administrator"
        ? { initials: "AD", title: "Campus Administrator", subtitle: "Demo admin role · coordinator@campus.edu" }
        : { initials: "JL", title: "Welcome back, Jordan", subtitle: "Demo student role · jordan.lee@campus.edu" };
  return (
    <section className="section page-section">
      <PageIntro eyebrow="My reports & updates" title="Your items, all in one place." description={isDemo ? "Follow your reports, match suggestions, and claim updates. Sensitive details stay private." : "Follow your reports and any claim updates. Shared status and match suggestions sync about once a minute while this page is open."} />
      <div className="track-summary"><div className="track-avatar">{isDemo ? demoIdentity.initials : (profileEmail?.slice(0, 2).toUpperCase() || "CF")}</div><div><b>{isDemo ? demoIdentity.title : "Your verified account"}</b><span>{isDemo ? demoIdentity.subtitle : profileEmail}</span></div>{isDemo && <span className="demo-chip">DEMO PROFILE</span>}</div>
      <div className="track-section-heading"><div><h2>Your reports</h2><p>Updates on items you’ve reported lost or found.</p></div><button className="button button-secondary button-small" onClick={onReport}><Plus size={15} /> New report</button></div>
      {myReports.length ? <div className="report-list">{myReports.map((item) => <article className="report-row" key={item.id}>
        {item.photo && <img className="report-row-photo" src={item.photo} alt="Your private item photo" />}
        <span className={`report-type-icon ${item.type}`}><PackageCheck size={19} /></span>
        <div className="report-row-main">
          <small>{item.type === "lost" ? "LOST ITEM" : "FOUND ITEM"} · REF {item.id.toUpperCase()}</small>
          <b>{item.title}</b>
          <span>{item.category} · {item.color} · {item.location} · {formatDate(item.date)}</span>
          {item.description && <span className="report-row-description">{item.description}</span>}
          {item.aiGenerated && <span className="ai-report-disclosure"><Sparkles size={12} /> AI-generated details · {item.aiReviewed ? "coordinator reviewed" : "not verified"}{typeof item.aiConfidence === "number" ? ` · extraction confidence estimate ${Math.round(item.aiConfidence * 100)}%` : ""}</span>}
          {item.aiGenerated && typeof item.aiConfidence === "number" && <span className="ai-report-missing">Model estimate only; not a measure of correctness.</span>}
          {item.aiGenerated && item.missingDetails && item.missingDetails.length > 0 && <span className="ai-report-missing">Could not determine: {item.missingDetails.join(", ")}</span>}
        </div>
        <StatusPill status={item.status} />
      </article>)}</div> : <EmptyState title="No reports just yet" text="When you report a lost or found item, it will show up here." action="Report an item" onClick={onReport} />}
      {possibleMatches.length > 0 && <><div className="track-section-heading claims-heading"><div><h2>Possible matches</h2><p>Simulated estimates or AI suggestions; confirm ownership privately.</p></div></div><div className="activity-match-list">{possibleMatches.map((match) => <article className="activity-match" key={match.id || `${match.lostReportId}-${match.itemId}`}><div><span className="match-kicker">POSSIBLE MATCH · {match.score}% estimated</span><h3>{match.item.title}</h3><p>{match.summary}</p><small>{match.reasons.join(" · ")}</small></div><div className="activity-match-actions"><button className="button button-secondary button-small" onClick={() => onViewMatchDetails(match.lostReportId)}>Match details</button><button className="button button-primary button-small" onClick={() => onMatch(match.item, match.lostReportId)}>Start private claim <ArrowRight size={14} /></button></div></article>)}</div></>}
      <div className="track-section-heading claims-heading"><div><h2>Claim updates</h2><p>Safe handover details appear here after coordinator approval.</p></div><button className="button button-secondary button-small" onClick={onOpenPickup}>Pickup confirmation <ArrowRight size={14} /></button></div>
      {claims.length ? <div className="claim-updates">{claims.map((claim) => {
        const item = data.items.find((entry) => entry.id === claim.itemId);
        if (!item) return null;
        const message = messages[claim.id];
        return (
          <article className="claim-update-card" key={claim.id}>
            <div className="claim-update-top"><span className="claim-update-icon"><PackageCheck size={18} /></span><div><small>CLAIM · {claim.id.toUpperCase()}</small><h3>{item.title}</h3></div><StatusPill status={statusLabel(claim.status)} /></div>
            {claim.status === "under_review" || claim.status === "flagged" ? <div className="claim-timeline"><span className="timeline-check"><Check size={12} /></span><span className="timeline-line" /><span className="timeline-current" /><span>Claim received</span><span>Coordinator review</span><small>Usually within one campus day</small></div> : null}
            {claim.status === "approved" && claim.isClaimant !== false && <div className="pickup-panel"><div className="pickup-success"><CheckCircle2 size={18} /><span><b>Your claim is approved.</b><small>Coordinate a public handover with the campus desk.</small></span></div><div className="pickup-details"><div><small>PICKUP POINT</small><b>Student Union · Welcome Desk</b></div><div><small>ONE-TIME HANDOVER CODE</small><b className="handover-code">{isDemo && demoRole === "finder" ? "Hidden from Finder" : claim.handoverCode}</b></div>{item.geo && <div><small>APPROVED ITEM PIN · PRIVATE</small><a className="location-link" href={`https://maps.google.com/?q=${item.geo.latitude},${item.geo.longitude}`} target="_blank" rel="noreferrer">Open exact map pin <ArrowUpRight size={13} /></a><small>One-time snapshot, not live tracking</small></div>}</div><form className="return-code-form" onSubmit={async (event) => { event.preventDefault(); const ok = await onCodeSubmit(claim.id, codes[claim.id] || ""); setMessages((current) => ({ ...current, [claim.id]: ok ? "Item marked as returned." : "That code doesn’t match. Please check and try again." })); }}><label className="field"><span>Confirm the return with your one-time code</span><input value={codes[claim.id] || ""} onChange={(event) => setCodes((current) => ({ ...current, [claim.id]: event.target.value }))} placeholder="Enter handover code" /></label><button className="button button-primary button-small">Confirm return</button></form></div>}
            {claim.status === "approved" && claim.isClaimant === false && <div className="returned-banner"><CheckCircle2 size={17} /> Claim approved. Ask the claimant for their one-time code on the Pickup page to confirm return.</div>}
            {claim.status === "returned" && <div className="returned-banner"><CheckCircle2 size={17} /> Returned successfully. Thank you for helping!</div>}
            {claim.status === "rejected" && <div className="review-banner">This claim wasn’t approved. If you think this is a mistake, contact the campus welcome desk.</div>}
            {message && <p className={message.startsWith("Item") ? "inline-success" : "inline-error"} role="status">{message}</p>}
          </article>
        );
      })}</div> : <EmptyState title="No claim updates yet" text="When you start a claim, its review and handover progress will appear here." />}
      <div className="privacy-footnote"><ShieldCheck size={16} /><span>{isDemo ? "Your profile and private clues are for this demo only. Never share sensitive personal details on public listings." : "Your verified account and private clues are protected. Never share sensitive personal details on public listings."}</span></div>
    </section>
  );
}

function PickupPage({
  data,
  isDemo,
  demoRole,
  isCoordinator,
  onCodeSubmit,
  onBack,
}: {
  data: SavedData;
  isDemo: boolean;
  demoRole: DemoRole;
  isCoordinator: boolean;
  onCodeSubmit: (claimId: string, code: string) => Promise<boolean>;
  onBack: () => void;
}) {
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const approved = data.claims.filter((claim) => claim.status === "approved");
  const returned = data.claims.filter((claim) => claim.status === "returned");

  return (
    <section className="section page-section narrow-section">
      <PageIntro
        eyebrow="Safe handover & verification"
        title="Pickup confirmation"
        description="Once a claim is approved, the claimant receives a one-time handover code. The person returning the item enters that code here to mark the item Returned."
        back={onBack}
      />
      <div className="pickup-guide-card">
        <ShieldCheck size={18} />
        <div>
          <b>Safe campus pickup instructions</b>
          <p>Meet at <b>Student Union · Welcome Desk</b> (or a staffed campus desk). Check a campus ID before handing over the item, then enter the claimant’s one-time handover code below.</p>
          {isDemo && demoRole === "finder" && (
            <small>Demo tip: Switch the role selector to <b>Student</b> or <b>Administrator</b> to read the generated handover code, then switch back to <b>Finder</b> to enter it.</small>
          )}
        </div>
      </div>

      <div className="track-section-heading claims-heading">
        <div><h2>Ready for pickup</h2><p>Enter the one-time handover code to confirm the return.</p></div>
      </div>
      {approved.length ? (
        <div className="claim-updates">
          {approved.map((claim) => {
            const item = data.items.find((entry) => entry.id === claim.itemId);
            if (!item) return null;
            const canSeeCode = isDemo ? demoRole !== "finder" : Boolean(claim.handoverCode && (claim.isClaimant || isCoordinator));
            const message = messages[claim.id];
            return (
              <article className="claim-update-card" key={claim.id}>
                <div className="claim-update-top">
                  <span className="claim-update-icon"><PackageCheck size={18} /></span>
                  <div><small>CLAIM · {claim.id.toUpperCase()} · {item.location}</small><h3>{item.title}</h3></div>
                  <StatusPill status="Ready for pickup" />
                </div>
                <div className="pickup-panel">
                  <div className="pickup-details">
                    <div><small>PICKUP LOCATION</small><b>Student Union · Welcome Desk</b></div>
                    <div>
                      <small>ONE-TIME HANDOVER CODE</small>
                      {canSeeCode && claim.handoverCode ? (
                        <b className="handover-code">{claim.handoverCode}</b>
                      ) : (
                        <b>Ask claimant for their code</b>
                      )}
                    </div>
                    {item.geo && (claim.isClaimant !== false || isCoordinator) && (
                      <div>
                        <small>APPROVED ITEM PIN · PRIVATE</small>
                        <a className="location-link" href={`https://maps.google.com/?q=${item.geo.latitude},${item.geo.longitude}`} target="_blank" rel="noreferrer">Open exact map pin <ArrowUpRight size={13} /></a>
                      </div>
                    )}
                  </div>
                  <form
                    className="return-code-form"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      const ok = await onCodeSubmit(claim.id, codes[claim.id] || "");
                      setMessages((current) => ({
                        ...current,
                        [claim.id]: ok ? "Handover confirmed. Item marked as Returned." : "That code doesn’t match. Check the code and try again.",
                      }));
                    }}
                  >
                    <label className="field">
                      <span>Enter claimant’s one-time handover code</span>
                      <input
                        value={codes[claim.id] || ""}
                        onChange={(event) => setCodes((current) => ({ ...current, [claim.id]: event.target.value }))}
                        placeholder="e.g. A1B2C3"
                      />
                    </label>
                    <button className="button button-primary button-small">Confirm return</button>
                  </form>
                </div>
                {message && <p className={message.startsWith("Handover") ? "inline-success" : "inline-error"} role="status">{message}</p>}
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState title="No active pickups waiting" text="Approve a claim in the Admin dashboard first to generate a one-time handover code." />
      )}

      {returned.length > 0 && (
        <>
          <div className="track-section-heading claims-heading">
            <div><h2>Completed returns</h2><p>Items safely reunited with their owners.</p></div>
          </div>
          <div className="claim-updates">
            {returned.map((claim) => {
              const item = data.items.find((entry) => entry.id === claim.itemId);
              if (!item) return null;
              return (
                <article className="claim-update-card" key={claim.id}>
                  <div className="claim-update-top">
                    <span className="claim-update-icon"><CheckCircle2 size={18} /></span>
                    <div><small>RETURNED · {claim.id.toUpperCase()}</small><h3>{item.title}</h3></div>
                    <StatusPill status="Returned" />
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function StatusPill({ status }: { status: string }) {
  const className = status === "Returned" ? "status-returned" : status === "Ready for pickup" ? "status-ready" : status === "Not approved" ? "status-muted" : status === "Claim under review" || status === "Needs a closer look" || status === "Needs review" ? "status-review" : "status-neutral";
  return <span className={`status-pill ${className}`}><span />{status}</span>;
}

function AdminReportRow({
  item,
  onReview,
  onStatusChange,
}: {
  item: CampusItem;
  onReview: (id: string, fields: { title: string; category: string; color: string; description: string }) => Promise<void>;
  onStatusChange: (id: string, status: ItemStatus) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [error, setError] = useState("");
  const [fields, setFields] = useState({
    title: item.title,
    category: item.category,
    color: item.color,
    description: item.description || "",
  });
  const needsReview = item.aiGenerated && item.status === "Needs review";

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await onReview(item.id, fields);
      setEditing(false);
    } catch (reviewError) {
      setError(errorMessage(reviewError));
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(nextStatus: ItemStatus) {
    setError("");
    setUpdatingStatus(true);
    try {
      await onStatusChange(item.id, nextStatus);
    } catch (statusError) {
      setError(errorMessage(statusError));
    } finally {
      setUpdatingStatus(false);
    }
  }

  return (
    <article className="admin-report-row">
      <span className="admin-claim-icon"><PackageCheck size={18} /></span>
      <div className="admin-report-main">
        <small>{item.type.toUpperCase()} REPORT · {item.id.toUpperCase()}</small>
        <b>{item.title}</b>
        <span>{item.category} · {item.color} · {item.location}</span>
        {item.aiGenerated && <span className="ai-report-disclosure"><Sparkles size={12} /> AI-generated details · {item.aiReviewed ? "coordinator reviewed" : "not verified"}{typeof item.aiConfidence === "number" ? ` · extraction confidence estimate ${Math.round(item.aiConfidence * 100)}%` : ""}</span>}
        {item.aiGenerated && typeof item.aiConfidence === "number" && <span className="ai-report-missing">Model estimate only; not a measure of correctness.</span>}
        {item.aiGenerated && item.missingDetails && item.missingDetails.length > 0 && <span className="ai-report-missing">Could not determine: {item.missingDetails.join(", ")}</span>}
        {item.geo && <a className="location-link admin-map-link" href={`https://maps.google.com/?q=${item.geo.latitude},${item.geo.longitude}`} target="_blank" rel="noreferrer">Open coordinator-only GPS pin <ArrowUpRight size={12} /></a>}
        {needsReview && <div className="ai-report-review">
          {!editing ? <button className="button button-secondary button-small" onClick={() => setEditing(true)}>Edit & review AI draft</button> : (
            <form className="ai-report-review-form" onSubmit={(event) => void submitReview(event)}>
              <label className="field"><span>Item name</span><input value={fields.title} maxLength={70} onChange={(event) => setFields((current) => ({ ...current, title: event.target.value }))} required /></label>
              <div className="form-grid">
                <label className="field"><span>Category</span><input value={fields.category} maxLength={60} onChange={(event) => setFields((current) => ({ ...current, category: event.target.value }))} required /></label>
                <label className="field"><span>Color</span><input value={fields.color} maxLength={40} onChange={(event) => setFields((current) => ({ ...current, color: event.target.value }))} required /></label>
              </div>
              <label className="field"><span>Description</span><textarea value={fields.description} maxLength={500} rows={3} onChange={(event) => setFields((current) => ({ ...current, description: event.target.value }))} required /></label>
              {error && <div className="form-error" role="alert">{error}</div>}
              <div className="admin-action-buttons"><button type="button" className="button button-quiet button-small" onClick={() => { setEditing(false); setError(""); }}>Cancel</button><button type="submit" className="button button-primary button-small" disabled={saving}>{saving ? "Saving…" : "Save edits & approve listing"}</button></div>
            </form>
          )}
        </div>}
      </div>
      {item.photo && <img className="admin-report-photo" src={item.photo} alt="Private coordinator view of the item photo" />}
      <div className="admin-status-controls">
        <StatusPill status={item.status} />
        <label className="sr-only" htmlFor={`status-${item.id}`}>Update status for {item.title}</label>
        <select
          id={`status-${item.id}`}
          className="admin-status-select"
          value={item.status}
          disabled={updatingStatus}
          onChange={(event) => void changeStatus(event.target.value as ItemStatus)}
        >
          {(["Reported", "Needs review", "Possible match", "Claim under review", "Ready for pickup", "Returned"] as const).map((statusOption) => (
            <option key={statusOption} value={statusOption}>{statusOption}</option>
          ))}
        </select>
      </div>
    </article>
  );
}

function AdminPage({ data, onUpdate, onStatusChange, onReviewReport, onOpenPickup, isDemo }: { data: SavedData; onUpdate: (id: string, status: ClaimStatus) => Promise<void>; onStatusChange: (id: string, status: ItemStatus) => Promise<void>; onReviewReport: (id: string, fields: { title: string; category: string; color: string; description: string }) => Promise<void>; onOpenPickup: () => void; isDemo: boolean }) {
  const [tab, setTab] = useState<"claims" | "reports" | "matches">("claims");
  const [showToast, setShowToast] = useState("");
  const [actionError, setActionError] = useState("");
  const [savingClaim, setSavingClaim] = useState(false);
  const pending = data.claims.filter((claim) => claim.status === "under_review" || claim.status === "flagged");
  const approvedCount = data.claims.filter((claim) => claim.status === "approved").length;
  const reports = data.items.filter((item) => item.type === "lost" || !item.sample);
  const matchReviews = (data.matches || [])
    .map((match) => ({
      match,
      lost: data.items.find((item) => item.id === match.lostReportId && item.type === "lost"),
      found: data.items.find((item) => item.id === match.itemId && item.type === "found"),
    }))
    .filter((entry): entry is typeof entry & { lost: CampusItem; found: CampusItem } =>
      Boolean(entry.lost && entry.found && !["Claim under review", "Ready for pickup", "Returned"].includes(entry.found.status)),
    )
    .sort((a, b) => b.match.score - a.match.score);
  async function review(claimId: string, status: ClaimStatus, successMessage: string) {
    setShowToast("");
    setActionError("");
    setSavingClaim(true);
    try {
      await onUpdate(claimId, status);
      setShowToast(successMessage);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSavingClaim(false);
    }
  }
  return (
    <section className="section page-section admin-section">
      <div className="admin-header-row"><PageIntro eyebrow="CampusFind · administrator dashboard" title="A thoughtful return starts here." description="Review matches and claims, flag suspicious requests, update statuses, and approve pickups." /><span className="demo-chip admin-demo-chip"><span className="demo-pulse" /> {isDemo ? "DEMO ADMIN" : "AUTHORIZED COORDINATOR"}</span></div>
      <div className="admin-stats"><div><span className="stat-icon stat-blue"><Search size={17} /></span><div><strong>{reports.length}</strong><small>Active reports</small></div><span className="stat-trend">{isDemo ? "in demo" : "workspace"}</span></div><div><span className="stat-icon stat-amber"><Clock3 size={17} /></span><div><strong>{pending.length}</strong><small>Claims to review</small></div><span className="stat-trend">needs attention</span></div><div><span className="stat-icon stat-green"><CheckCircle2 size={17} /></span><div><strong>{data.claims.filter((claim) => claim.status === "returned").length}</strong><small>Items returned</small></div><span className="stat-trend">{approvedCount ? `${approvedCount} ready for pickup` : isDemo ? "this term" : "in workspace"}</span></div></div>
      <div className="admin-workspace">
        <div className="admin-main">
          <div className="admin-tabs"><button className={tab === "claims" ? "admin-tab active" : "admin-tab"} onClick={() => setTab("claims")}>Claims needing review <span>{pending.length}</span></button><button className={tab === "matches" ? "admin-tab active" : "admin-tab"} onClick={() => setTab("matches")}>Matches <span>{matchReviews.length}</span></button><button className={tab === "reports" ? "admin-tab active" : "admin-tab"} onClick={() => setTab("reports")}>Item reports <span>{reports.length}</span></button></div>
          {showToast && <div className="inline-success" role="status"><CheckCircle2 size={16} />{showToast}<button onClick={() => setShowToast("")} aria-label="Dismiss"><X size={14} /></button></div>}
          {actionError && <div className="form-error" role="alert">{actionError}</div>}
          {tab === "claims" ? (
            pending.length ? <div className="admin-claim-list">{pending.map((claim) => {
              const found = data.items.find((item) => item.id === claim.itemId);
              const lost = data.items.find((item) => item.id === claim.lostReportId);
              if (!found || !lost) return null;
              return (
                <article className="admin-claim-card" key={claim.id}>
                  <div className="admin-claim-heading"><span className="admin-claim-icon"><PackageCheck size={19} /></span><div><small>CLAIM {claim.id.toUpperCase()} · {claim.createdAt}</small><h3>{found.title}</h3></div><StatusPill status={statusLabel(claim.status)} /></div>
                  <div className="claim-compare"><div><small>CLAIMANT</small><b>{claim.claimant}</b><span>{claim.email}</span></div><ArrowRight size={16} /><div><small>LOST REPORT</small><b>{lost.title}</b><span>{lost.location} · {formatDate(lost.date)}</span></div></div>
                  <div className="private-review"><ShieldCheck size={16} /><div><small>PRIVATE OWNERSHIP CHECK · COORDINATOR ONLY</small><p><b>Claim detail:</b> “{claim.answer}”</p>{lost.privateClue && <p><b>Owner’s private clue:</b> “{lost.privateClue}”</p>}{lost.marks && <p><b>Lost-item marks:</b> “{lost.marks}”</p>}{found.marks && <p><b>Found-item marks:</b> “{found.marks}”</p>}{found.geo && <p><b>Found pin:</b> {found.geo.latitude}, {found.geo.longitude} (±{found.geo.accuracyMeters} m)</p>}<span>Compare discreetly. These details are never public.</span></div></div>
                  {(lost.photo || found.photo) && <div className="coordinator-photos"><small>COORDINATOR-ONLY PHOTO REFERENCES · NOT ANALYZED</small><div>{lost.photo && <figure><img src={lost.photo} alt="Photo uploaded with the lost report" /><figcaption>Lost report</figcaption></figure>}{found.photo && <figure><img src={found.photo} alt="Photo uploaded with the found report" /><figcaption>Found report</figcaption></figure>}</div></div>}
                  <div className="ai-review"><span className="ai-spark"><Sparkles size={15} /></span><div><b>{isDemo ? "Matching assistant suggestion" : "AI matching context"} <span className="demo-chip">{isDemo ? "SIMULATED" : "GEMINI"}</span></b><p>{isDemo ? `${matchScore(lost, found).score}% detail overlap — ${matchScore(lost, found).reasons.join(", ")}. This is an estimate only; please review the claim details.` : "Gemini suggestions are shown to the reporter before a claim and are not stored as verified evidence. Independently review private ownership details before deciding."}</p></div></div>
                  <div className="admin-actions"><button className="admin-detail-button" onClick={onOpenPickup}>Pickup codes <ArrowUpRight size={14} /></button><div className="admin-action-buttons"><button className="button button-quiet button-small" disabled={savingClaim} onClick={() => void review(claim.id, "flagged", "Claim flagged as suspicious or disputed for closer review.")}>Flag suspicious</button><button className="button button-reject button-small" disabled={savingClaim} onClick={() => void review(claim.id, "rejected", "Claim rejected. The item is available for other claims.")}>Reject</button><button className="button button-primary button-small" disabled={savingClaim} onClick={() => void review(claim.id, "approved", "Claim approved. A one-time handover code is ready on the Pickup page.")}>Approve claim <Check size={14} /></button></div></div>
                </article>
              );
            })}</div> : <EmptyState title="All caught up" text="There are no claims waiting for review. Check Pickup codes to complete approved handovers." action="Open Pickup confirmation" onClick={onOpenPickup} />
          ) : tab === "reports" ? (
            <div className="admin-report-list">{reports.map((item) => <AdminReportRow key={item.id} item={item} onReview={onReviewReport} onStatusChange={onStatusChange} />)}</div>
          ) : (
            matchReviews.length ? <div className="admin-claim-list">{matchReviews.map(({ match, lost, found }) => (
              <article className="admin-claim-card" key={match.id || `${lost.id}-${found.id}`}>
                <div className="admin-claim-heading"><span className="admin-claim-icon"><Sparkles size={18} /></span><div><small>AI SUGGESTION · {match.score}% · NOT VERIFIED</small><h3>{lost.title} &rarr; {found.title}</h3></div><StatusPill status={found.status} /></div>
                <div className="claim-compare"><div><small>LOST REPORT</small><b>{lost.color} · {lost.size}</b><span>{lost.location} · {formatDate(lost.date)}</span></div><ArrowRight size={16} /><div><small>FOUND REPORT</small><b>{found.color} · {found.size}</b><span>{found.location} · {formatDate(found.date)}</span></div></div>
                <div className="ai-review"><span className="ai-spark"><Sparkles size={15} /></span><div><b>{match.summary}</b><p>{match.reasons.join(" · ")}</p></div></div>
                <div className="private-review"><ShieldCheck size={16} /><div><small>COORDINATOR-ONLY DETAILS</small>{lost.privateClue && <p><b>Owner clue:</b> “{lost.privateClue}”</p>}{lost.marks && <p><b>Lost-item marks:</b> “{lost.marks}”</p>}{found.marks && <p><b>Found-item marks:</b> “{found.marks}”</p>}<span>AI is advisory. Verify independently and never treat the score as proof.</span></div></div>
                {(lost.photo || found.photo) && <div className="coordinator-photos"><small>PRIVATE PHOTO REFERENCES</small><div>{lost.photo && <figure><img src={lost.photo} alt="Lost report photo for coordinator comparison" /><figcaption>Lost report</figcaption></figure>}{found.photo && <figure><img src={found.photo} alt="Found report photo for coordinator comparison" /><figcaption>Found report</figcaption></figure>}</div></div>}
                <div className="admin-actions"><button className="admin-detail-button" onClick={() => setTab("reports")}>Review source reports <ArrowUpRight size={14} /></button></div>
              </article>
            ))}</div> : <EmptyState title="No AI suggestions to review" text="New lost and found reports will create private match suggestions when possible." />
          )}
        </div>
        <aside className="admin-side">
          <div className="admin-side-card">
            <div className="side-card-heading"><span className="aside-icon"><Sparkles size={17} /></span><span className="demo-chip">{isDemo ? "DEMO AI" : "GEMINI"}</span></div>
            <div className="eyebrow">Coordinator assistant</div><h3>Review with care.</h3><p>AI suggestions help organize details. You remain in control of every decision.</p>
            <div className="assistant-item"><span className="assistant-indicator" /><span><b>Intake assistant</b><small>Report details organized</small></span></div>
            <div className="assistant-item"><span className="assistant-indicator" /><span><b>Matching assistant</b><small>Similar items suggested</small></span></div>
            <div className="assistant-item"><span className="assistant-indicator review" /><span><b>Verification assistant</b><small>Private clues need review</small></span></div>
            <div className="assistant-item"><span className="assistant-indicator" /><span><b>Coordinator assistant</b><small>Human decision required</small></span></div>
            <div className="side-card-note"><ShieldCheck size={15} /> {isDemo ? "Simulated roles · no live AI service connected" : "AI suggestions only · coordinator retains final decision"}</div>
          </div>
          <div className="admin-help-card"><div className="help-icon"><Heart size={18} /></div><h3>Good work has a ripple effect.</h3><p>Every careful return makes campus feel a little more like home.</p></div>
        </aside>
      </div>
    </section>
  );
}
