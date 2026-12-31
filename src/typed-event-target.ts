import {check} from '@augment-vir/assert';
import {type ExtractEventByType, type ExtractEventTypes} from './events/event-types.js';
import {type TypedEventListenerOrEventListenerObject} from './listener.js';

/**
 * Extract event types from an already-defined `TypedEventTarget` instance or sub-class.
 *
 * @category Internal
 */
export type EventTypesFromEventTarget<EventTargetGeneric extends TypedEventTarget<Event>> =
    EventTargetGeneric extends TypedEventTarget<infer InferredEventTypeGeneric>
        ? InferredEventTypeGeneric
        : never;

/**
 * An EventTarget sub-class with typing for allowed events.
 *
 * @category Main
 */
export class TypedEventTarget<const PossibleEvents extends Readonly<Event>> extends EventTarget {
    protected setupListeners: {
        type: string;
        callback: TypedEventListenerOrEventListenerObject<any>;
        capture: boolean;
        signal: AbortSignal | undefined;
        /** Aborted when this listener is removed, to clean up its `once` tracker. */
        onceTrackerController: AbortController;
    }[] = [];

    /**
     * Get a count of all currently attached listeners. If a listener is removed, it will no longer
     * be counted.
     */
    public getListenerCount(): number {
        this.removeAbortedSetupListeners();
        return this.setupListeners.length;
    }

    /**
     * Add an event listener. Has the same API as the built-in `EventTarget.addEventListener` method
     * but with added event types.
     */
    public override addEventListener<const EventType extends ExtractEventTypes<PossibleEvents>>(
        type: EventType,
        callback: TypedEventListenerOrEventListenerObject<
            ExtractEventByType<PossibleEvents, EventType>
        > | null,
        options?: boolean | AddEventListenerOptions | undefined,
    ): void {
        const capture = readCapture(options);
        const signal = check.isBoolean(options) ? undefined : options?.signal;

        /** The native `EventTarget` ignores duplicate listeners and listeners with aborted signals. */
        if (callback && !signal?.aborted && !this.findSetupListener(type, callback, capture)) {
            const setupListener = {
                type,
                callback,
                capture,
                signal,
                onceTrackerController: new AbortController(),
            };

            if (!check.isBoolean(options) && options?.once) {
                /**
                 * Added before the listener itself so that a `stopImmediatePropagation()` call
                 * inside the listener can't stop this from firing.
                 */
                super.addEventListener(
                    type,
                    () => {
                        this.removeSetupListener(setupListener);
                    },
                    {
                        capture,
                        once: true,
                        signal: setupListener.onceTrackerController.signal,
                    },
                );
            }

            this.setupListeners.push(setupListener);
        }

        super.addEventListener(
            type,
            callback as EventListenerOrEventListenerObject | null,
            options,
        );
    }

    /**
     * Dispatch a typed event. Has the same API as the built-in `EventTarget.dispatchEvent` method
     * but with added event types.
     */
    public override dispatchEvent(event: PossibleEvents): boolean {
        return super.dispatchEvent(event);
    }

    /**
     * Remove an already-added event listener. Has the same API as the built-in
     * `EventTarget.removeEventListener` method but with added event types.
     */
    public override removeEventListener<const EventType extends ExtractEventTypes<PossibleEvents>>(
        type: EventType,
        callback: TypedEventListenerOrEventListenerObject<
            ExtractEventByType<PossibleEvents, EventType>
        > | null,
        options?: boolean | EventListenerOptions | undefined,
    ): void {
        super.removeEventListener(
            type,
            callback as EventListenerOrEventListenerObject | null,
            options,
        );

        const setupListener = this.findSetupListener(type, callback, readCapture(options));
        if (setupListener) {
            this.removeSetupListener(setupListener);
        }
    }

    /**
     * Find the tracked listener that the native `EventTarget` would treat as the same listener:
     * same `type`, `callback`, and `capture`. Listeners whose signal has aborted are pruned first.
     */
    protected findSetupListener(
        type: string,
        callback: TypedEventListenerOrEventListenerObject<any> | null,
        capture: boolean,
    ) {
        this.removeAbortedSetupListeners();
        return this.setupListeners.find((listener) => {
            return (
                listener.type === type &&
                listener.callback === callback &&
                listener.capture === capture
            );
        });
    }

    /**
     * Per the DOM spec, an `EventTarget` drops a listener as soon as its signal aborts, before any
     * of the signal's `abort` listeners run, so aborted listeners are pruned here instead of from
     * an `abort` listener. Listening to the signal would also keep this target from being garbage
     * collected for as long as the signal lives.
     */
    protected removeAbortedSetupListeners() {
        this.setupListeners
            .filter((listener) => listener.signal?.aborted)
            .forEach((listener) => this.removeSetupListener(listener));
    }

    /**
     * Stop tracking a listener and clean up its `once` tracker. This does not remove the listener
     * from the native `EventTarget`.
     */
    protected removeSetupListener(
        setupListener: Readonly<TypedEventTarget<any>['setupListeners'][number]>,
    ) {
        setupListener.onceTrackerController.abort();
        this.setupListeners = this.setupListeners.filter((listener) => listener !== setupListener);
    }

    /** Remove all currently attached event listeners. */
    public removeAllEventListeners(): void {
        this.setupListeners.forEach((listenerSetup) => {
            super.removeEventListener(
                listenerSetup.type,
                listenerSetup.callback,
                listenerSetup.capture,
            );
            this.removeSetupListener(listenerSetup);
        });
    }

    /** Remove all internal state to free up resources. */
    public destroy(): void {
        this.removeAllEventListeners();
    }
}

/**
 * `capture` is the only option that's part of a listener's identity, as in the native
 * `EventTarget`.
 */
function readCapture(options: boolean | Readonly<EventListenerOptions> | undefined) {
    return check.isBoolean(options) ? options : !!options?.capture;
}
