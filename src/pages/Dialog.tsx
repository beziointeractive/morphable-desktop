/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import { emit, type UnlistenFn } from "@tauri-apps/api/event";

import { ScrollArea } from "@/components/ui/scroll-area";
import { useSettings } from "@/hooks/useSettings";
import { useWindowReveal } from "@/hooks/useWindowReveal";
import { useWindowCommunication } from "@/hooks/useWindowCommunication";
import { sendToWindow } from "@/lib/platform/tauri";
import { isSameDialog } from "@/lib/core/dialogQueue";
import { cn } from "@/lib/core/utils";
import WarningIcon from "@/assets/warning.png";
import InfoIcon from "@/assets/information.png";
import { DialogChoice, DialogPayload } from "@/engine/Types";
import { WINDOW_EVENTS } from "@/lib/core/constants";
const appWindow = getCurrentWebviewWindow()

/** The lone button a dialog falls back to when it is a notice, not a question. */
const ACKNOWLEDGE: DialogChoice = { id: 'ok', label: 'OK' };

const TONE_CLASSES: Record<string, string> = {
    default: 'dark:bg-[#3B3B3B] dark:hover:bg-[#4B4B4B] text-muted-foreground',
    primary: 'bg-primary text-primary-foreground hover:bg-primary/90 border-primary',
    destructive: 'dark:bg-[#3B3B3B] dark:hover:bg-destructive/80 text-destructive hover:text-destructive-foreground',
};

export function Dialog() {
    const [payload, setPayload] = useState<DialogPayload | null>(null);
    const { appSettings, themeReady } = useSettings();
    useWindowReveal(themeReady && payload !== null);
    const { listenToEvent } = useWindowCommunication();
    const [isLoading, setIsLoading] = useState(true);

    // Read by handlers that are registered once and outlive any one message.
    const payloadRef = useRef<DialogPayload | null>(null);
    const answered = useRef(false);

    /**
     * Sends the answer back, at most once.
     *
     * Closing is left to the caller so this can also serve the dismissal path,
     * where the window is already on its way out.
     */
    const report = useCallback(async (choiceId: string | null) => {
        if (answered.current) return;
        answered.current = true;
        const replyTo = payloadRef.current?.replyTo;
        if (!replyTo) return;
        try {
            await sendToWindow(replyTo.window, replyTo.event, choiceId);
        } catch (error) {
            console.error('Error replying to dialog asker:', error);
        }
    }, []);

    useEffect(() => {
        // The listener is released. It was not, so under StrictMode both mounts
        // left a handler live for the whole life of the page — invisible only
        // because the same-dialog guard below absorbed the second one, and that
        // guard exists for the *sender's* redelivery rather than for this.
        let disposed = false;
        let unlisten: UnlistenFn | undefined;

        const setup = async () => {
            try {
                unlisten = await listenToEvent(WINDOW_EVENTS.dialogMessage, (data: DialogPayload) => {
                    // Whoever asked the outgoing question hears "dismissed"
                    // before it is replaced. Each window serialises its own
                    // dialogs, but this window is shared between the launcher
                    // and the editor, so one of them can still displace the
                    // other's — and a displaced asker that is never told waits
                    // for an answer that can no longer come.
                    //
                    // Only a *different* dialog counts as displacing this one.
                    // The same payload arrives more than once by design: the
                    // sender keeps it readable until it settles so a dropped
                    // push can be recovered by the next request. Reading a redelivery
                    // as a displacement answered the question with "dismissed"
                    // before it was ever on screen, so every button did nothing.
                    if (!isSameDialog(payloadRef.current, data)) void report(null);

                    payloadRef.current = data;
                    answered.current = false;
                    setPayload(data);
                    setIsLoading(false);
                });
                if (disposed) {
                    unlisten();
                    return;
                }
                // Only now: this window is created hidden and shows itself when
                // its message lands, so asking any earlier is asking for an
                // answer it cannot yet hear — and a dialog nobody ever sees.
                await emit(WINDOW_EVENTS.requestDialogMessage);
            } catch (err) {
                console.error('Error listening for dialog messages:', err);
                // No payload will ever arrive without a listener — stop the
                // spinner so the fallback "unknown message" body renders.
                setIsLoading(false);
            }
        };
        setup().catch(err => console.error('Error setting up dialog listener:', err));

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [listenToEvent, report]);


    // Shutting the window is an answer too — "none of them" — and whoever is
    // waiting on this dialog has to hear it, or it waits forever.
    useEffect(() => {
        let unlisten: (() => void) | undefined;
        appWindow.onCloseRequested(async () => { await report(null); })
            .then(fn => { unlisten = fn; })
            .catch(err => console.error('Error watching for dialog close:', err));
        return () => unlisten?.();
    }, [report]);

    const choose = async (choiceId: string) => {
        try {
            await report(choiceId);
            try {
                await appWindow.destroy();
            } catch {
                await appWindow.close();
            }
        } catch (error) {
            console.error('Error closing dialog:', error);
        }
    };

    if (isLoading) {
        return (
            <div className={`flex h-screen items-center justify-center bg-background ${appSettings.theme}`}>
                <div className="text-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mx-auto mb-4" />
                    <p className="text-sm text-muted-foreground">Loading Message...</p>
                </div>
            </div>
        );
    }

    const type = payload?.type || 'warning';
    const icon = type === 'info' ? InfoIcon : WarningIcon;
    const choices = payload?.choices?.length ? payload.choices : [ACKNOWLEDGE];

    return (
        <div className={`flex h-screen w-screen flex-col bg-background text-muted-foreground ${appSettings.theme}`}>

            <ScrollArea className="flex-1 min-h-0 p-6">
                <div className="flex gap-6 pr-3">
                    <img src={icon} alt={`${type} Icon`} className="w-12 h-12 shrink-0" />
                    <p className="text-[13px] leading-relaxed tracking-wide whitespace-pre-wrap py-1">
                        {payload?.message || "An unknown message has occurred."}
                    </p>
                </div>
            </ScrollArea>

            {/* Footer Actions. The last choice leads, so the safe answer sits
                where the OK button always was. */}
            <div className="flex items-end justify-end gap-2 p-4 pt-0">
                {choices.map((choice) => (
                    <button
                        key={choice.id}
                        onClick={() => void choose(choice.id)}
                        autoFocus={choice === choices[choices.length - 1]}
                        className={cn(
                            "min-w-[80px] border px-4 py-1.5 text-[12px] font-semibold transition-all cursor-pointer",
                            // The webview's own focus ring is a white outline
                            // on a dark face, which reads as a highlight rather
                            // than as a caret — the app's ring says the same
                            // thing in the app's own voice.
                            "outline-none focus-visible:ring-[2px] focus-visible:ring-ring/50",
                            TONE_CLASSES[choice.tone ?? 'default'],
                        )}
                    >
                        {choice.label}
                    </button>
                ))}
            </div>

            {/* Subtle border around the whole window face */}
            <div className="pointer-events-none absolute inset-0 border border-white/5" />
        </div>
    );
}
