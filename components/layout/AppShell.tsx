"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { ModelInfoDialog } from "@/components/chat/dialogs/ModelInfoDialog";
import { SystemMessageDialog } from "@/components/chat/dialogs/SystemMessageDialog";
import { ChatView } from "@/components/chat/view/ChatView";
import { StorageWatcher } from "@/components/chat/view/StorageWatcher";
import { CompareView } from "@/components/compare/CompareView";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { AppHeader } from "@/components/layout/header/AppHeader";
import { NoticeBar } from "@/components/layout/NoticeBar";
import { AppSidebar } from "@/components/layout/sidebar/AppSidebar";
import { NewProjectDialog } from "@/components/layout/sidebar/NewProjectDialog";
import { SettingsDialog } from "@/components/settings/SettingsDialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile, useOnBreakpointCross } from "@/hooks/ui/useMediaQuery";
import { useStore } from "@/hooks/useStore";
import { paneEntries } from "@/lib/chat/broadcast";
import { ForegroundChatProvider } from "@/lib/chat/context";
import { activeChatStore } from "@/lib/chat/foreground";
import { startNewChat } from "@/lib/chat/panes";
import { compareStore } from "@/lib/stores/compare";
import { watchHealth } from "@/lib/stores/health";
import { modelsStore, selectActiveEntry } from "@/lib/stores/models";
import { noticeStore } from "@/lib/stores/notice";
import { setCommandOpen, setMobileSidebarOpen, toggleSidebar, uiStore } from "@/lib/stores/ui";
import { cn } from "@/lib/utils";

/**
 * Application frame: collapsible sidebar (sheet on mobile), header, chat
 * column, global dialogs and keyboard shortcuts. It keeps the reachability of
 * the models in use fresh: the active one and the compare panes' models.
 */
export function AppShell() {
    const t = useTranslations("common");
    const sidebarOpen = useStore(uiStore, (state) => state.sidebarOpen);
    const mobileOpen = useStore(uiStore, (state) => state.mobileSidebarOpen);
    const compareEnabled = useStore(compareStore, (state) => state.enabled);
    const foregroundEpoch = useStore(activeChatStore, (state) => state.epoch);
    const isMobile = useIsMobile();

    // The frame stays transparent until the config and its notice are known, so it never shifts
    const configStatus = useStore(modelsStore, (state) => state.configStatus);
    const noticeReady = useStore(noticeStore, (state) => state.ready);

    // A config that never answers shows the frame after two seconds anyway
    const [late, setLate] = useState(false);
    const revealed = late || (configStatus !== "loading" && noticeReady);

    useEffect(() => {
        const timer = setTimeout(() => setLate(true), 2000);
        return () => clearTimeout(timer);
    }, []);

    useOnBreakpointCross(isMobile, () => {
        if (mobileOpen) setMobileSidebarOpen(false);
    });

    useEffect(
        () =>
            watchHealth(() => {
                const active = selectActiveEntry(modelsStore.getState());
                const panes = compareStore.getState().enabled ? paneEntries() : [];
                return active ? [active, ...panes] : panes;
            }),
        [],
    );

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const mod = event.metaKey || event.ctrlKey;
            if (!mod) return;
            if (event.key === "k") {
                event.preventDefault();
                setCommandOpen(true);
            } else if (event.key === "b") {
                event.preventDefault();
                toggleSidebar();
            } else if (event.shiftKey && event.key.toLowerCase() === "o") {
                event.preventDefault();
                startNewChat();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    return (
        <div
            className={cn(
                "flex h-dvh flex-col transition-opacity duration-200 motion-reduce:transition-none",
                !revealed && "pointer-events-none opacity-0",
            )}
        >
            <NoticeBar />
            <div className="flex min-h-0 flex-1">
                <aside
                    inert={!sidebarOpen}
                    className={cn(
                        "hidden shrink-0 overflow-hidden border-r border-sidebar-border transition-[width] duration-200 ease-out motion-reduce:transition-none md:block",
                        sidebarOpen ? "w-62 lg:w-72" : "w-0 border-r-0",
                    )}
                >
                    <div className="h-full w-62 lg:w-72">
                        <AppSidebar />
                    </div>
                </aside>
                <Sheet open={mobileOpen} onOpenChange={setMobileSidebarOpen}>
                    <SheetContent
                        side="left"
                        className="w-72 p-0"
                        showCloseButton={false}
                        aria-describedby={undefined}
                    >
                        <SheetTitle className="sr-only">{t("appName")}</SheetTitle>
                        <AppSidebar />
                    </SheetContent>
                </Sheet>
                <main className="flex min-w-0 flex-1 flex-col">
                    <AppHeader />
                    {compareEnabled ? (
                        <CompareView />
                    ) : (
                        <ForegroundChatProvider key={foregroundEpoch}>
                            <ChatView />
                        </ForegroundChatProvider>
                    )}
                </main>
                <SettingsDialog />
                <CommandPalette />
                <NewProjectDialog />
                <ModelInfoDialog />
                <SystemMessageDialog />
                <StorageWatcher />
            </div>
        </div>
    );
}
