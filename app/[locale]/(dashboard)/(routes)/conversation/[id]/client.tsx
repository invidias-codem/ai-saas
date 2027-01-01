"use client";

import React, { useState, useEffect, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';

import { KoFiNudge } from "@/components/kofi-nudge";
import { FileGateNudge } from "@/components/file-gate-nudge";
import { useSupportNudge } from "@/hooks/use-support-nudge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AlertCircle, Ellipsis, Plus, Code, Sparkles, Layers3, Cpu, Search, Zap, FileText, Brain } from "lucide-react";
import { BrandIcon } from "@/lib/icons/brandIcons";
import { ShareIconButton } from "@/components/share-button";
import { cn } from "@/lib/utils";
import { ChatBubbleIcon, PersonIcon } from "@radix-ui/react-icons";
import { submitFeedback } from "@/lib/feedback/submitFeedback";
import { UploadedDoc } from "@/components/documents/NeuralArchivalUploader";
import { ContextualNudge } from "@/components/workspaces/ContextualNudge";
import { SyncStatusIndicator } from "@/components/harness/SyncStatusIndicator";
import { useWorkspaceSyncStatus } from "@/hooks/useWorkspaceSyncStatus";
import { useChatScroll } from "@/components/chat/useChatScroll";
import { ScrollToBottom } from "@/components/chat/ScrollToBottom";
import { useFileUpload } from "@/components/chat/useFileUpload";
import { useSessionSync } from "@/components/chat/useSessionSync";
import { useMemoryInsights } from "@/components/chat/useMemoryInsights";
import { MemoryInsights } from "@/components/chat/MemoryInsights";
import { GenerationCard, useBuildReferences } from "@/components/chat/GenerationCard";
import { GenerationPricing } from "@/components/weaver-genesis/ThreadIdentity";
import { confirmProposal, deliverGeneration } from "@/components/weaver-genesis/deliverGeneration";
import { conversationEndpoint, operationHeaders } from "@/lib/ucol/routing/weaverTransport";
import { needsFormatSuggestion, proposeGeneration, type Proposal } from "@/lib/ucol/routing/chatGeneration";
import { GenerationReview, ProjectReady, type Draft } from "@/components/weaver-genesis/GenerationReview";
import { suggestFormat, formats, type Format } from "@/lib/ucol/routing/generation";
import { StylePicker, useNoteStyle } from "@/components/weaver-genesis/NoteTools";
import { ThreadIdentity } from "@/components/weaver-genesis/ThreadIdentity";
import { useChatStream } from "@/components/chat/useChatStream";
import { Composer } from "@/components/chat/Composer";
import { RuntimeStatusBar } from "@/components/chat/RuntimeStatusBar";
import { InlineMediaCard } from "@/components/chat/InlineMediaCard";
import { MediaApprovalCard } from "@/components/chat/MediaApprovalCard";
import type { MediaEnvelope, ApprovalEnvelope, ModelSwitchEvent, ProviderErrorEvent } from "@/lib/media/envelope";
import { clearSessionMemoryStorage } from "@/lib/sessionClientMemory";
import { useSessionCleanup } from "@/lib/useSessionCleanup";
import { createNewConversation } from "@/lib/conversationManager";
import { useSupabaseChat } from "@/app/hooks/useSupabaseChat";
import { useRuntimeStore } from "@/lib/store/runtimeStore";
import { usePricingModal } from "@/lib/store/pricing-modal-store";

// New Agentic Integration
import { ModelProvider, useModel } from "@/contexts/ModelContext";
import { ModelToggle } from "@/components/chat/ModelToggle";
import { SourceDisplay, Source } from "@/components/chat/SourceDisplay";
import { ArtifactCard } from "@/components/chat/ArtifactCard";
import { parseArtifacts } from "@/lib/llm/artifacts";

// Upload compression: client-side lz-string for large base64 payloads, transparent to the API schema.
// Decompression happens on the server for /api/analyze-upload; chat remains uncompressed to preserve streaming behavior.

// Message structure
interface Message {
  text: string;
  role: "user" | "bot";
  timestamp: Date;
  sources?: Source[];
  media?: MediaEnvelope[];
  approvalRequest?: ApprovalEnvelope;
  modelSwitch?: ModelSwitchEvent;
  providerError?: ProviderErrorEvent;
}

interface ConversationContext {
  ownerId?: string;
  workspaceId: string | null;
  workspaceName: string | null;
  operatingProfileId: string | null;
  operatingProfileName: string | null;
  operatingProfileMode: string | null;
}

// Safe Chart Component
interface ChartDataPoint {
  name: string;
  value: number;
  [key: string]: any;
}

const SafeChart = ({ data }: { data: ChartDataPoint[] }) => {
    const isMounted = useSyncExternalStore(
        () => () => {},
        () => true,
        () => false
    );

    if (!isMounted) return null;

  return (
    <div className="my-6 w-full overflow-hidden rounded-lg border bg-card p-4 shadow-sm">
      <div className="overflow-x-auto w-full" style={{ minHeight: '300px' }}>
        <ResponsiveContainer width="100%" height={300} minWidth={300}>
          {data.length <= 5 ? (
            <PieChart>
              <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} fill="#8884d8" label>
                {data.map((_entry, index: number) => <Cell key={`cell-${index}`} fill={['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884d8'][index % 5]} />)}
              </Pie>
              <Tooltip contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
            </PieChart>
          ) : (
            <BarChart data={data} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
              <XAxis dataKey="name" angle={-30} textAnchor="end" height={60} interval={0} fontSize={10} tickLine={false} axisLine={false} />
              <YAxis fontSize={10} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }} />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="value" fill="#6366f1" radius={[4, 4, 0, 0]} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// Chart rendering component
const RenderTableAsChart = ({ node, ...props }: any) => {
  let chartData: { name: string; value: number }[] | null = null;
  try {
    const table = node;
    const headers = table.children?.[0]?.children?.map((th: any) => th.children?.[0]?.value) || [];
    const rows = table.children?.slice(1)?.map((tr: any) =>
      tr.children?.map((td: any) => td.children?.[0]?.value)
    ) || [];

    if (headers.length === 2 && rows.length > 0 && !isNaN(parseFloat(rows[0][1]))) {
      chartData = rows.map((row: any) => ({ name: row[0], value: parseFloat(row[1]) }));
    }
  } catch (e) {
    console.error("Error parsing/rendering chart:", e);
  }

  if (chartData) {
    return <SafeChart data={chartData} />;
  }

  return (
    <div className="my-4 w-full overflow-x-auto">
      <table className="w-full" {...props}>
        {props.children}
      </table>
    </div>
  );
};

function modeLabel(mode?: string | null) {
  switch (mode) {
    case 'research': return 'Research Analyst';
    case 'agentic': return 'Agentic Operator';
    case 'drafting': return 'Drafting Partner';
    case 'memory_native': return 'Memory-Native Assistant';
    case 'copilot': return 'Fast Copilot';
    default: return 'Custom Profile';
  }
}

// Module-scope icon component — avoids creating a component alias during render
// (react-hooks/static-components).
function ProfileModeIcon({ mode, className }: { mode?: string | null; className?: string }) {
  switch (mode) {
    case 'research': return <Search className={className} />;
    case 'agentic': return <Zap className={className} />;
    case 'drafting': return <FileText className={className} />;
    case 'memory_native': return <Brain className={className} />;
    case 'copilot': return <Cpu className={className} />;
    default: return <Cpu className={className} />;
  }
}

// Module-scope typing indicator (react-hooks/static-components).
function TypingIndicator({ agentMode }: { agentMode: string | undefined }) {
  if (agentMode === 'agentic') {
    return (
      <div className="flex items-center space-x-3 mb-6 animate-in fade-in duration-300">
        <Avatar className="h-8 w-8 ring-1 ring-border/50">
          <AvatarImage src="/lattice-logo.png" alt="Weaver avatar" />
          <AvatarFallback className="bg-accent text-accent-foreground text-xs">AI</AvatarFallback>
        </Avatar>
        <div className="flex items-center space-x-2 text-primary text-sm font-medium motion-safe:animate-pulse">
          <Sparkles className="w-4 h-4" />
          <span>Thinking & Executing Code...</span>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center space-x-3 mb-6 animate-in fade-in duration-300">
      <Avatar className="h-8 w-8 ring-1 ring-border/50">
        <AvatarImage src="/lattice-logo.png" alt="Weaver avatar" />
        <AvatarFallback className="bg-accent text-accent-foreground text-xs">AI</AvatarFallback>
      </Avatar>
      <div className="flex items-center space-x-1.5 h-8">
        <div className="h-2 w-2 bg-primary rounded-full motion-safe:animate-bounce [animation-delay:-0.3s]"></div>
        <div className="h-2 w-2 bg-primary rounded-full motion-safe:animate-bounce [animation-delay:-0.15s]"></div>
        <div className="h-2 w-2 bg-primary rounded-full motion-safe:animate-bounce"></div>
      </div>
    </div>
  );
}

function ConversationPageGlobalWrapper({
  conversationId,
  initialMessages = [],
  conversationContext,
  initialConsultantGreeting,
  weaverHome,
}: {
  conversationId: string;
  initialMessages?: any[];
  conversationContext: ConversationContext;
  initialConsultantGreeting?: string | null;
  weaverHome?: string;
}) {
  return (
    <ModelProvider>
      <ConversationPage
        conversationId={conversationId}
        initialMessages={initialMessages}
        conversationContext={conversationContext}
        initialConsultantGreeting={initialConsultantGreeting}
        weaverHome={weaverHome}
      />
    </ModelProvider>
  )
}

// Internal Page Component
function ConversationPage({
  conversationId,
  initialMessages,
  conversationContext,
  initialConsultantGreeting,
  weaverHome,
}: {
  conversationId: string;
  initialMessages: any[];
  conversationContext: ConversationContext;
  initialConsultantGreeting?: string | null;
  weaverHome?: string;
}) {
  const t = useTranslations("Conversation");

  const convertedInitialMessages = React.useMemo(() => initialMessages.map(msg => ({
    id: msg.id,
    role: msg.role,
    text: msg.text,
    timestamp: new Date(msg.timestamp),
    sources: msg.sources
  })), [initialMessages]);
  // Weaver history is server-prefetched behind a fresh plan check. Avoid a
  // second, ungated realtime feed that would also discard media metadata.
  const { messages: supabaseMessages } = useSupabaseChat(weaverHome ? "" : conversationId, convertedInitialMessages);
  const style = useNoteStyle(Boolean(weaverHome));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [generating, setGenerating] = useState(false);
  const pricing = React.useContext(GenerationPricing);
  const generationRun = React.useRef<AbortController | null>(null);
  const [generationStatus, setGenerationStatus] = useState("");
  const [suggested, setSuggested] = useState<{ prompt: string; format: Format }>();
  const builds = useBuildReferences(weaverHome ? conversationContext.ownerId : undefined,
    conversationContext.workspaceId, conversationId);
  const [project, setProject] = useState<Blob>();
  useEffect(() => () => generationRun.current?.abort(), [conversationId]);
  const { agentMode: manualMode } = useModel();
  const agentMode = weaverHome ? undefined : manualMode;
  const [messages, setMessages] = useState<Message[]>(() => 
    initialMessages.map(msg => ({
      ...msg,
      timestamp: new Date(msg.timestamp)
    }))
  );

  // Nudge Integration
  const { showNudge, trackActivity, dismissNudge } = useSupportNudge();

  const [error, setError] = useState<string | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showContextSheet, setShowContextSheet] = useState(false);
  const [showGreeting, setShowGreeting] = useState<boolean>(() => Boolean(initialConsultantGreeting || (weaverHome && !initialMessages.length)));
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([]);
  const [showFileGateNudge, setShowFileGateNudge] = useState(false);
  const { open: openPricingModal } = usePricingModal();

  // Sync Supabase messages to local state with deduplication.
  // Genuine external-state synchronization (external store → local state).
  useEffect(() => {
    if (!weaverHome && supabaseMessages && supabaseMessages.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMessages(prev => {
        // Merge: keep optimistic user messages not yet in Supabase
        const supabaseTimestamps = new Set(supabaseMessages.map(m => m.timestamp.getTime()));
        const pendingOptimistic = prev.filter(
          m => m.role === 'user' && !supabaseTimestamps.has(m.timestamp.getTime())
        );
        return [...supabaseMessages, ...pendingOptimistic];
      });
      setShowGreeting(false);
    }
  }, [supabaseMessages, weaverHome]);

  // File attachment lifecycle (T2): upload state transitions + GCS/base64 logic.
  const {
    selectedFiles,
    previewFileId,
    fileInputRef,
    attachFiles,
    handleFileChange,
    togglePreview,
    removeFile,
    retryFile,
    clearFile,
    buildFilePayloads,
  } = useFileUpload(setError, Boolean(weaverHome));
  const [userId, setUserId] = useState("");
  const [debugExecutionMode, setDebugExecutionMode] = useState<string | undefined>(undefined);
  const [debugIntent, setDebugIntent] = useState<string | undefined>(undefined);

  // Workspace sync status (only when workspaceId is available)
  const syncStatus = useWorkspaceSyncStatus(
    conversationContext.workspaceId || ""
  );

  // Memory insights (T5): episodic suggestion + memory count + pulse
  const {
    memoryCount,
    isMemoryPulsing,
    swarmSuggestion,
  } = useMemoryInsights({
    workspaceId: conversationContext.workspaceId,
    messageCount: messages.length,
    initialMessageCount: initialMessages.length,
  });

  // GitHub OAuth connect (redirects to /api/integrations/github/auth)
  const handleGitHubConnect = () => {
    window.location.href = "/api/integrations/github/auth"; // Trigger OAuth
  };

  const startChat = async () => {
    if (weaverHome && conversationContext.workspaceId) {
      const url = new URL(weaverHome, window.location.origin);
      url.pathname = url.pathname.replace(/\/weaver\/genesis$/, "/conversation/new");
      url.searchParams.set("workspaceId", conversationContext.workspaceId);
      url.searchParams.set("surface", "weaver");
      window.location.assign(url);
      return;
    }
    const newConv = await createNewConversation();
    if (newConv) {
      clearSessionMemoryStorage(conversationId);
      window.location.href = `/conversation/${newConv.id}`;
    }
  };

  // Refs
  useSessionCleanup();

  // Chat scroll management (T1): refs, manual scroll-to-bottom, and
  // "scrolled up" detection that drives the floating ScrollToBottom button.
  const {
    bottomRef,
    chatContainerRef,
    scrollToBottom,
    showScrollButton,
  } = useChatScroll(messages.length);

  const GREETING_MESSAGE = "Hi there! How can I assist you today? Feel free to ask me anything or attach a file for insights.";

  // No auto-scroll - let users scroll manually to read responses from the beginning

  // --- Session & Sync (T3): session/device id, memory restore/persist, cloud sync ---
  const {
    sessionId,
    deviceId,
    multiDeviceStatus,
    sessionRestored,
  } = useSessionSync({
    enabled: !weaverHome,
    conversationId,
    userId,
    messages,
    onRestoreMessages: setMessages,
    onSetUserId: setUserId,
    onHideGreeting: () => setShowGreeting(false),
  });

  // --- Core streaming pipeline (T6): input + submit + stream parsing ---
  const {
    responseStyle,
    progressNote,
    offlineTurns,
    clearOffline,
    userInput,
    setUserInput,
    loading,
    streaming,
    streamingContent,
    handleInputChange,
    handleSendMessage,
    handleKeyPress,
  } = useChatStream({
    weaver: Boolean(weaverHome),
    styleChoice: style.choice,
    reviewGeneration: weaverHome ? prompt => {
      const format = suggestFormat(prompt, selectedFiles.length === 1 && selectedFiles[0].type.startsWith('image/'))
        ?? (!selectedFiles.length && suggested?.prompt === prompt ? suggested.format : null);
      if (selectedFiles.length) {
        if (format !== 'gif') return false;
        if (selectedFiles.length !== 1 || !selectedFiles[0].type.startsWith('image/')) {
          setError('Attach one photo to create a GIF.');
          return true;
        }
        setDraft({ format, prompt, photo: selectedFiles[0].file });
        return true;
      }
      if (!format && needsFormatSuggestion(prompt)) {
        void resolveCreativeRequest(prompt);
        return true;
      }
      if (format) {
        const proposal = proposeGeneration(prompt, pricing, format);
        setDraft({ format, prompt, reason: proposal?.kind === 'review' ? proposal.reason : undefined });
      }
      return Boolean(format);
    } : undefined,
    conversationId,
    userId: conversationContext.ownerId ?? userId,
    workspaceId: conversationContext.workspaceId,
    agentMode,
    messages,
    setMessages,
    selectedFiles,
    buildFilePayloads,
    clearFile,
    uploadedDocs,
    setError,
    setShowGreeting,
    setDebugExecutionMode,
    setDebugIntent,
    setShowFileGateNudge,
    openPricingModal,
    trackActivity,
  });

  const inferred = suggested?.prompt === userInput.trim() ? suggested.format : undefined;
  const proposal = React.useMemo(() => weaverHome && !draft && !selectedFiles.length && !uploadedDocs.length
    && userInput.length <= 5100 ? proposeGeneration(userInput, pricing, inferred) : null,
    [weaverHome, draft, selectedFiles.length, uploadedDocs.length, userInput, pricing, inferred]);

  async function resolveCreativeRequest(prompt: string) {
    if (generationRun.current) return;
    const controller = new AbortController();
    generationRun.current = controller;
    setGenerating(true);
    setGenerationStatus("Finding the right creation tool…");
    setError(null);
    try {
      const response = await fetch(conversationEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json", ...operationHeaders("suggest") },
        body: JSON.stringify({ conversationId, prompt }), signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const { format } = await response.json();
      if (controller.signal.aborted) return;
      if (!formats.includes(format)) throw new Error();
      setSuggested({ prompt, format });
    } catch {
      if (!controller.signal.aborted) setError("Couldn’t choose a tool. Name the format or use Create media or code.");
    } finally {
      if (!controller.signal.aborted) {
        generationRun.current = null;
        setGenerating(false);
        setGenerationStatus("");
      }
    }
  }

  function appendGeneration(prompt: string, text: string, media?: MediaEnvelope[]) {
    setShowGreeting(false);
    setMessages(previous => [...previous,
      { text: prompt, role: "user", timestamp: new Date() },
      { text, role: "bot", timestamp: new Date(), media },
    ]);
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView());
  }

  async function generateFromChat(selected: Proposal) {
    if (loading || generating || generationRun.current || selected !== proposal) return;
    if (navigator.onLine === false) {
      setError("Reconnect to generate. Nothing was submitted.");
      return;
    }
    const controller = new AbortController();
    generationRun.current = controller;
    setGenerating(true);
    setError(null);
    setGenerationStatus("Creating " + selected.label + "… You can keep typing.");
    const original = userInput;
    setUserInput("");
    let delivered = false;
    try {
      const request = confirmProposal(selected, conversationId, crypto.randomUUID());
      const result = await deliverGeneration(request, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === 'error') {
        if (result.upgrade) openPricingModal();
        setError(result.error);
        return;
      }
      if (result.kind === 'queued') {
        builds.add(result.reference);
        appendGeneration(original, "Full build queued. You can keep chatting while it runs.");
      } else if (result.kind === 'code') {
        setProject(result.archive);
        appendGeneration(original, "Built your project for download in this session.");
      } else appendGeneration(original, result.summary, [result.media]);
      delivered = true;
    } catch {
      if (!controller.signal.aborted) setError("The response was interrupted. Check history before trying again.");
    } finally {
      if (!controller.signal.aborted) {
        if (!delivered) setUserInput(current => current || original);
        setGenerationStatus("");
        setGenerating(false);
        generationRun.current = null;
      }
    }
  }

  // ─── Sync local runtime state to global store for dashboard shell ──────────
  useEffect(() => {
    const store = useRuntimeStore.getState();
    store.setRuntime({
      agentMode,
      loading,
      streaming,
      error,
      executionMode: debugExecutionMode,
      intent: debugIntent,
    });
  }, [agentMode, loading, streaming, error, debugExecutionMode, debugIntent]);

  // ---------------------------------------------------------------

  return (
    // 1. USE 100dvh (Dynamic Viewport Height) to fix mobile browser bar cutoffs
    <div className="flex flex-col h-full bg-background text-foreground relative overflow-hidden">
      <KoFiNudge isOpen={showNudge} onClose={dismissNudge} />
      <FileGateNudge isOpen={showFileGateNudge} onClose={() => setShowFileGateNudge(false)} />

      {/* Header - Compact: structural nav + overflow menu */}
      <header className="flex-none px-3 py-2 sm:px-4 sm:py-3 border-b border-border bg-card z-20 flex items-center justify-between sticky top-0">
        {weaverHome ? (
          <ThreadIdentity
            home={weaverHome}
            busy={loading || streaming || generating}
            responding={Boolean(streamingContent)}
            error={Boolean(error)}
          />
        ) : (
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-accent flex items-center justify-center shrink-0">
            <ChatBubbleIcon className="h-4 w-4 text-primary" />
          </div>
          <h1 className="text-sm font-semibold leading-tight truncate">Weaver</h1>
        </div>

        )}

        {/* Desktop-only indicators */}
        <div className="hidden lg:flex items-center gap-2">
          <RuntimeStatusBar
            agentMode={agentMode}
            loading={loading}
            streaming={streaming}
            streamingContent={streamingContent}
            error={error}
            executionMode={debugExecutionMode}
            intent={debugIntent}
            pendingApproval={false}
          />
          {conversationContext.workspaceId && (
            <SyncStatusIndicator
              syncStatus={syncStatus}
              variant="compact"
            />
          )}
          <MemoryInsights
            memoryCount={memoryCount}
            isMemoryPulsing={isMemoryPulsing}
            variant="compact"
          />
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={startChat}
          >
            <Plus className="h-3 w-3" />
            New Chat
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={handleGitHubConnect}
            aria-label="Connect GitHub"
            title="Connect GitHub"
          >
            <BrandIcon name="Github" className="h-4 w-4 fill-current" size={16} />
          </Button>
        </div>

        <Sheet open={showMobileMenu} onOpenChange={setShowMobileMenu}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground lg:hidden" aria-label="More options">
              <Ellipsis className="h-5 w-5" aria-hidden="true" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-[min(20rem,90vw)] overflow-y-auto bg-card pt-12 text-card-foreground">
            <SheetTitle className="mb-4">Options</SheetTitle>
            <SheetDescription className="sr-only">Conversation mode, memory, and connections.</SheetDescription>
            <div className="space-y-4">
              {weaverHome ? (
                <p className="text-sm text-muted-foreground">Weaver picks a model automatically for each request.</p>
              ) : (
                <ModelToggle disabled={loading || streaming} />
              )}
              <RuntimeStatusBar
                agentMode={agentMode}
                loading={loading}
                streaming={streaming}
                streamingContent={streamingContent}
                error={error}
                executionMode={debugExecutionMode}
                intent={debugIntent}
                pendingApproval={false}
              />
              {conversationContext.workspaceId && (
                <SyncStatusIndicator
                  syncStatus={syncStatus}
                  variant="compact"
                />
              )}
              <MemoryInsights
                memoryCount={memoryCount}
                isMemoryPulsing={isMemoryPulsing}
                variant="mobile"
              />
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start gap-2"
                onClick={startChat}
              >
                <Plus className="h-4 w-4" />
                New Chat
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start gap-2"
                onClick={handleGitHubConnect}
              >
                <BrandIcon name="Github" className="h-4 w-4 fill-current" size={16} />
                Connect GitHub
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </header>

      {weaverHome && <StylePicker {...style} resolved={responseStyle} />}
      {/* Main Chat Area - Flex grow with native scroll for better mobile feel */}
      <div ref={chatContainerRef} className="flex-1 overflow-y-auto overflow-x-hidden w-full motion-safe:scroll-smooth">
        <div className="max-w-3xl mx-auto w-full px-4 py-6 md:px-6 min-h-0">

          {/* Context Summary Chip — collapsed on mobile, expanded on desktop */}
          {!weaverHome && (conversationContext.workspaceName || conversationContext.operatingProfileName) && (
            <div className="mb-4">
              <Sheet open={showContextSheet} onOpenChange={setShowContextSheet}>
                <SheetTrigger asChild>
                  <button type="button" className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-chrome px-3 py-2 text-left md:hidden">
                    <span className="flex min-w-0 items-center gap-2 text-xs font-medium">
                      <Layers3 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{conversationContext.workspaceName || conversationContext.operatingProfileName}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{modeLabel(conversationContext.operatingProfileMode)}</span>
                  </button>
                </SheetTrigger>
                <SheetContent side="bottom" className="max-h-[70dvh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-card-foreground">
                  <SheetTitle className="mb-4 pr-8">Context</SheetTitle>
                  <SheetDescription className="sr-only">Workspace and operating profile for this conversation.</SheetDescription>
                  <div className="space-y-3">
                    {conversationContext.workspaceName && (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-accent px-3 py-2 text-sm">
                        <Layers3 className="h-4 w-4 text-primary" />
                        <span className="min-w-0 break-words font-medium">{conversationContext.workspaceName}</span>
                      </div>
                    )}
                    {conversationContext.operatingProfileName && (
                      <div className="flex items-center gap-2 rounded-lg border border-border bg-accent px-3 py-2 text-sm">
                        <ProfileModeIcon mode={conversationContext.operatingProfileMode} className="h-4 w-4 text-primary" />
                        <span className="min-w-0 break-words font-medium">{conversationContext.operatingProfileName}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">· {modeLabel(conversationContext.operatingProfileMode)}</span>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {conversationContext.operatingProfileName
                        ? `This conversation is running inside your workspace with the ${modeLabel(conversationContext.operatingProfileMode)} profile.`
                        : 'This conversation is attached to your active workspace context.'}
                    </p>
                  </div>
                </SheetContent>
              </Sheet>

              {/* Desktop: full info box (original) */}
              <div className="hidden md:block rounded-2xl border border-border bg-chrome px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium mb-2">
                  {conversationContext.workspaceName && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-accent px-2.5 py-1 text-accent-foreground">
                      <Layers3 className="h-3.5 w-3.5" />
                      {conversationContext.workspaceName}
                    </span>
                  )}
                  {conversationContext.operatingProfileName && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-accent px-2.5 py-1 text-accent-foreground">
                      <ProfileModeIcon mode={conversationContext.operatingProfileMode} className="h-3.5 w-3.5" />
                      {conversationContext.operatingProfileName}
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {conversationContext.operatingProfileName
                    ? `This conversation is running inside your workspace with the ${modeLabel(conversationContext.operatingProfileMode)} profile. Per-task prompting can be shaped here instead of forcing a global chat mode.`
                    : 'This conversation is attached to your active workspace context.'}
                </p>
              </div>

            </div>
          )}

          {!weaverHome && <ContextualNudge 
            className="mb-6 animate-in fade-in slide-in-from-top-2 duration-500" 
            actionIntended={agentMode === 'agentic' ? 'agentic execution' : undefined} 
          />}

          {/* Greeting / Empty State */}
          {showGreeting && (
            <div className="flex flex-col items-center justify-center min-h-[40vh] text-center motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in duration-300">
              <div className="h-16 w-16 rounded-2xl bg-accent flex items-center justify-center border border-primary/20 mb-6">
                <Sparkles className="h-8 w-8 text-primary" />
              </div>
              <div className="space-y-2 max-w-xl mb-6">
                <h2 className="text-2xl md:text-3xl font-semibold tracking-tight text-foreground">
                  {weaverHome ? 'What’s on your mind?' : initialConsultantGreeting ? 'Your consultant is ready' : 'What would you like to explore?'}
                </h2>
                <p className="text-muted-foreground text-sm md:text-base leading-relaxed">
                  {weaverHome ? 'Talk something through, research a question or start a project. Auto adapts to your recent messages in this note.' : initialConsultantGreeting
                    ? initialConsultantGreeting
                    : 'Start a conversation, attach a file, or choose a prompt below to see Lattice in action.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-2xl">
                {(weaverHome ? [
                  'Help me research a question and check the sources',
                  'I want to talk about my day. Just listen for now.',
                  'Turn my ideas into a plan with next steps',
                  'Make a funny reaction GIF',
                ] : [
                  'Help me think through an architecture decision',
                  'Review this code and suggest improvements',
                  'Research a topic and summarize what you find',
                  'Generate an image from a short description',
                ]).map((suggestion) => (
                  <button
                    key={suggestion}
                    onClick={() => setUserInput(suggestion)}
                    className="text-left rounded-2xl border border-border bg-card hover:bg-accent/60 hover:border-primary px-4 py-3 text-sm md:text-base text-foreground transition-colors duration-200"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Message List */}
          {messages.map((msg, index) => (
            <div key={index} className={cn(
              "group w-full mb-6 flex",
              msg.role === "user" ? "justify-end" : "justify-start"
            )}>
              <div className={cn(
                "flex max-w-[90%] md:max-w-[85%] gap-3",
                msg.role === "user" ? "flex-row-reverse" : "flex-row"
              )}>
                {/* Avatars */}
                <div className="flex-shrink-0 mt-1">
                  {msg.role === "bot" ? (
                    <Avatar className="h-8 w-8 ring-1 ring-border/50 bg-background">
                      <AvatarImage src="/lattice-logo.png" alt="Weaver avatar" />
                      <AvatarFallback className="text-[10px] bg-accent text-accent-foreground">AI</AvatarFallback>
                    </Avatar>
                  ) : (
                    <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center">
                      <PersonIcon className="h-4 w-4 text-primary" />
                    </div>
                  )}
                </div>

                {/* Content Bubble */}
                <div className={cn(
                  "relative text-sm md:text-base leading-relaxed break-words min-w-0",
                  msg.role === "user"
                    ? cn("rounded-[20px] rounded-tr-sm px-4 py-3 md:px-5 md:py-4 shadow-sm",
                      weaverHome ? "weaver-outgoing" : "bg-chrome text-foreground")
                    : "bg-transparent text-foreground px-0 py-0" // Gemini/Claude-style bot (no bubble)
                )}>
                  {msg.role === "bot" ? (
                    <>
                      {(() => {
                        const { text: artifactFreeText, artifacts } = parseArtifacts(msg.text);
                        return (
                          <>
                            {artifacts.map((artifact, artifactIndex) => (
                              <ArtifactCard key={`${conversationId}:${index}:artifact:${artifactIndex}`} artifact={artifact} />
                            ))}
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                table: RenderTableAsChart,
                                pre: ({ node, ...props }) => (
                                  <div className="relative w-full overflow-hidden my-4 rounded-xl border bg-zinc-950 dark:bg-zinc-900 shadow-md">
                                    <div className="flex items-center justify-between px-4 py-2 bg-zinc-900 border-b border-zinc-800">
                                      <span className="text-xs text-zinc-400 font-mono">code</span>
                                    </div>
                                    <pre {...props} className="p-4 overflow-x-auto text-xs text-zinc-50 font-mono leading-relaxed scrollbar-thin scrollbar-thumb-zinc-700" />
                                  </div>
                                ),
                                code({ node, className, children, ...props }) {
                                  const match = /language-(\w+)/.exec(className || '');
                                  return match ? (
                                    <code className={className} {...props}>{children}</code>
                                  ) : (
                                    <code className="bg-muted px-1.5 py-0.5 rounded-md font-mono text-[13px] text-copper-text" {...props}>{children}</code>
                                  );
                                },
                                p: ({ node, ...props }) => <p {...props} className="mb-4 last:mb-0" />,
                                ul: ({ node, ...props }) => <ul {...props} className="list-disc list-outside ml-4 mb-4 space-y-2 marker:text-muted-foreground" />,
                                ol: ({ node, ...props }) => <ol {...props} className="list-decimal list-outside ml-4 mb-4 space-y-2 marker:text-muted-foreground" />,
                                li: ({ node, ...props }) => <li {...props} className="pl-1" />,
                                h1: ({ node, ...props }) => <h1 {...props} className="text-2xl font-semibold mb-4 mt-6 first:mt-0 tracking-tight" />,
                                h2: ({ node, ...props }) => <h2 {...props} className="text-xl font-semibold mb-3 mt-5 tracking-tight" />,
                                h3: ({ node, ...props }) => <h3 {...props} className="text-lg font-medium mb-2 mt-4" />,
                                blockquote: ({ node, ...props }) => <blockquote {...props} className="border-l-4 border-primary/40 pl-4 italic text-muted-foreground my-4" />,
                                a: ({ node, ...props }) => <a {...props} className="text-primary hover:text-indigo-600 font-medium underline underline-offset-4 transition-colors" target="_blank" rel="noreferrer" />,
                                th: ({ node, ...props }) => <th {...props} className="border-b border-border px-4 py-2 text-left font-semibold bg-muted/30" />,
                                td: ({ node, ...props }) => <td {...props} className="border-b border-border px-4 py-2" />,
                              }}
                            >
                              {artifactFreeText}
                            </ReactMarkdown>
                          </>
                        );
                      })()}

                      {/* Action Bar (Copy/Share + Feedback) - fades in */}
                      <div className="mt-2 flex gap-2 items-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                        <ShareIconButton
                          content={{
                            title: "Weaver Response",
                            text: msg.text.substring(0, 300),
                            url: typeof window !== "undefined" ? window.location.href : undefined,
                          }}
                          className="h-8 w-8 bg-background border rounded-full hover:bg-muted text-muted-foreground"
                        />

                        {index > 0 && messages[index - 1]?.role === "user" && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              className="h-8 px-3 rounded-full border bg-background text-xs text-muted-foreground hover:bg-muted"
                              onClick={() =>
                                submitFeedback({
                                  source: "web",
                                  conversationId,
                                  messageId: `${conversationId}:${index}`,
                                  input: messages[index - 1]?.text ?? "",
                                  output: msg.text,
                                  rating: 1,
                                  labels: ["thumbs_up"],
                                  promptVersion: "conversation-page",
                                  model: agentMode,
                                })
                              }
                            >
                              👍
                            </button>
                            <button
                              type="button"
                              className="h-8 px-3 rounded-full border bg-background text-xs text-muted-foreground hover:bg-muted"
                              onClick={() =>
                                submitFeedback({
                                  source: "web",
                                  conversationId,
                                  messageId: `${conversationId}:${index}`,
                                  input: messages[index - 1]?.text ?? "",
                                  output: msg.text,
                                  rating: -1,
                                  labels: ["thumbs_down"],
                                  promptVersion: "conversation-page",
                                  model: agentMode,
                                })
                              }
                            >
                              👎
                            </button>
                          </div>
                        )}
                      </div>
                      <SourceDisplay sources={msg.sources || []} />
                      {msg.modelSwitch && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-muted bg-muted/30 px-2 py-1 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/80">Model fallback</span>
                          <span>{msg.modelSwitch.from}</span>
                          <span aria-hidden>→</span>
                          <span>{msg.modelSwitch.to}</span>
                          {msg.modelSwitch.reason ? (
                            <span className="text-muted-foreground/70">({msg.modelSwitch.reason})</span>
                          ) : null}
                        </div>
                      )}
                      {msg.providerError && (
                        <div
                          role="status"
                          className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-warning/30 bg-warning-surface px-2 py-1 text-xs text-warning"
                        >
                          <span className="font-medium">Response interrupted</span>
                          <span className="text-warning">
                            {msg.providerError.reason === 'token_limit'
                              ? 'Weaver reached the reply length limit. Ask it to continue from the last sentence.'
                              : 'Weaver couldn’t finish this reply. You can keep the partial answer and try again.'}
                          </span>
                        </div>
                      )}
                      {msg.approvalRequest && (
                        <MediaApprovalCard
                          weaver={Boolean(weaverHome)}
                          approvalRequest={msg.approvalRequest}
                          onResolved={(media) => {
                            setMessages((prev) =>
                              prev.map((m) =>
                                m.timestamp.getTime() === msg.timestamp.getTime()
                                  ? { ...m, media, approvalRequest: undefined }
                                  : m
                              )
                            );
                          }}
                        />
                      )}
                      {msg.media && msg.media.length > 0 && (
                        <div className="mt-3">
                          {msg.media.map((env, i) => (
                            <InlineMediaCard allowGif={Boolean(weaverHome)} key={`${msg.timestamp.getTime()}-media-${i}`} envelope={env} />
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  )}
                </div>
              </div>
            </div>
          ))}

          {/* Streaming Message - Current chunk */}
          {streaming && streamingContent && (
            <div className="group w-full mb-6 flex justify-start">
              <div className="flex max-w-[90%] md:max-w-[85%] gap-3 flex-row">
                <div className="flex-shrink-0 mt-1">
                  <Avatar className="h-8 w-8 ring-1 ring-border/50 bg-background">
                    <AvatarImage src="/lattice-logo.png" alt="Weaver avatar" />
                    <AvatarFallback className="text-[10px] bg-accent text-accent-foreground">AI</AvatarFallback>
                  </Avatar>
                </div>
                <div className="relative text-sm md:text-base leading-relaxed break-words bg-transparent text-foreground px-0 py-0 motion-safe:animate-pulse">
                  <p className="whitespace-pre-wrap">{streamingContent}</p>
                </div>
              </div>
            </div>
          )}

          {offlineTurns.length > 0 && (
            <section className="mb-6 space-y-3 rounded-2xl border p-4" aria-label="Local conversation" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-sm">
                <strong>On this device only · Cleared when you leave</strong>
                <button type="button" className="underline" disabled={loading} onClick={clearOffline}>Clear</button>
              </div>
              {offlineTurns.map((turn, i) => (
                <div className="whitespace-pre-wrap break-words" key={i}>
                  <p className="font-medium">{turn.prompt}</p>
                  <p className="my-1 text-xs text-muted-foreground">Weaver · {turn.revision}</p>
                  <p>{turn.answer}</p>
                </div>
              ))}
            </section>
          )}

          {loading && !streamingContent && (progressNote
            ? <p role="status" aria-live="polite" className="mb-4 px-2 text-sm text-muted-foreground">{progressNote}</p>
            : <TypingIndicator agentMode={agentMode} />)}

          {/* Error Message */}
          {error && (
            <div className="flex justify-center mb-4 animate-in fade-in slide-in-from-bottom-2">
              <div role="alert" className="flex items-center gap-2 text-destructive bg-destructive/5 border border-destructive/20 px-4 py-2 rounded-full text-sm">
                <AlertCircle className="h-4 w-4" />
                {error}
              </div>
            </div>
          )}

          {/* Invisible element to scroll to */}
          <div ref={bottomRef} className="h-4" />
        </div>
      </div>

      {/* Scroll to Bottom Button */}
      {showScrollButton && <ScrollToBottom onClick={scrollToBottom} />}

      {weaverHome && builds.items.length > 0 && <div className="mx-auto max-h-[44dvh] w-full max-w-3xl overflow-auto px-3">
        {builds.items.map(reference => <GenerationCard key={reference.buildId} reference={reference}
          conversationId={conversationId} dismiss={() => builds.dismiss(reference)} />)}
      </div>}

      {/* Input Area - Floating & Glassmorphism */}
      {weaverHome && draft ? (
        <GenerationReview
          draft={draft}
          onQueued={builds.add}
          context={messages.slice(-2).map(m => m.text.slice(0, 320)).join("\n")}
          conversationId={conversationId}
          setBusy={setGenerating}
          upgrade={openPricingModal}
          close={() => setDraft(null)}
          chatOnly={() => { setDraft(null); void handleSendMessage(true); }}
          complete={(prompt, text, media) => {
            if (draft.photo) clearFile();
            appendGeneration(prompt, text, media);
            setUserInput("");
            setDraft(null);
          }}
        />
      ) : project ? <ProjectReady archive={project} done={() => setProject(undefined)} /> : <Composer
        generationStatus={generationStatus}
        generation={proposal?.kind === 'ready' && !loading && !generating ? {
          proposal, confirm: () => void generateFromChat(proposal), chat: () => void handleSendMessage(true),
        } : undefined}
        useLocalNote={weaverHome ? (text, replace) => setUserInput(previous => !replace && previous && previous !== text
          ? previous + "\n" + text : text) : undefined}
        create={weaverHome && !selectedFiles.length ? () => setDraft({
          format: proposal?.format ?? suggestFormat(userInput) ?? 'image', prompt: userInput,
          options: proposal?.kind === 'ready' ? proposal.options : undefined,
          reason: proposal?.kind === 'review' ? proposal.reason : undefined,
        }) : undefined}
        archivalEnabled={!weaverHome}
        workspaceId={conversationContext.workspaceId}
        userInput={userInput}
        loading={loading || generating}
        agentMode={agentMode}
        swarmSuggestion={swarmSuggestion}
        selectedFiles={selectedFiles}
        previewFileId={previewFileId}
        fileInputRef={fileInputRef}
        uploadedDocs={uploadedDocs}
        setUploadedDocs={setUploadedDocs}
        handleInputChange={handleInputChange}
        handleSendMessage={() => void handleSendMessage()}
        handleKeyPress={handleKeyPress}
        handleFileChange={handleFileChange}
        attachFiles={attachFiles}
        togglePreview={togglePreview}
        removeFile={removeFile}
        retryFile={retryFile}
      />}
    </div>
  );
}

export default ConversationPageGlobalWrapper;
