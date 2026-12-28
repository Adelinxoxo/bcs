import { createRenderer, nextTick } from "vue";
import type { App, Component } from "vue";

// Just enough of a web page to open the window's screens and use them.

type Handler = (event: unknown) => void;

export class FakeNode {
    /** Nothing can be seen here, so there is nothing to draw on either */
    getContext(): object {
        return { clearRect: () => {}, drawImage: () => {} };
    }
    [key: string]: unknown;
    children: FakeNode[] = [];
    parent: FakeNode | null = null;
    props: Record<string, unknown> = {};
    listeners: Record<string, Handler[]> = {};
    style: Record<string, unknown> = { setProperty: () => {} };
    dataset: Record<string, string> = {};
    classList = { add: () => {}, remove: () => {}, toggle: () => {} };
    value = "";
    text = "";
    selectedIndex = -1;

    constructor(readonly tag: string) {}

    get textContent(): string { return this.text + this.children.map((child) => child.textContent).join(""); }
    set textContent(text: string) { this.children = []; this.text = text; }
    get options(): FakeNode[] { return this.all().filter((node) => node.tag === "option"); }
    get isConnected(): boolean { return true; }
    all(): FakeNode[] { return this.children.flatMap((child) => [child, ...child.all()]); }
    appendChild(child: FakeNode): FakeNode { this.insert(child, null); return child; }
    insert(child: FakeNode, before: FakeNode | null): void {
        child.remove();
        const at = before ? this.children.indexOf(before) : -1;
        this.children.splice(at < 0 ? this.children.length : at, 0, child);
        child.parent = this;
    }
    remove(): void {
        this.parent?.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
    }
    addEventListener(type: string, handler: Handler): void { (this.listeners[type] ??= []).push(handler); }
    removeEventListener(): void {}
    setAttribute(name: string, value: unknown): void { this.props[name] = value; }
    getAttribute(name: string): unknown { return this.props[name] ?? null; }
    removeAttribute(name: string): void { delete this.props[name]; }
    contains(): boolean { return true; }
    getRootNode(): object { return {}; }
    getBoundingClientRect(): object { return { x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
    querySelector(): null { return null; }
    querySelectorAll(): FakeNode[] { return []; }
    focus(): void {}
    blur(): void {}
    select(): void {}
    scrollIntoView(): void {}
    click(): void { this.fire("click"); }

    handles(type: string): boolean {
        return this.listeners[type] !== undefined || typeof this.props[handlerName(type)] === "function" || Array.isArray(this.props[handlerName(type)]);
    }
    fire(type: string, more: object = {}): void {
        const event = { type, target: this, currentTarget: this, key: "", preventDefault: () => {}, stopPropagation: () => {}, stopImmediatePropagation: () => {}, ...more };
        for (const handler of [this.props[handlerName(type)], ...(this.listeners[type] ?? [])].flat()) {
            (handler as Handler | undefined)?.(event);
        }
    }
}

const handlerName = (type: string): string => `on${type[0]!.toUpperCase()}${type.slice(1)}`;

const { createApp } = createRenderer<FakeNode, FakeNode>({
    createElement: (tag) => new FakeNode(tag),
    createText: (text) => Object.assign(new FakeNode("#text"), { text }),
    createComment: () => new FakeNode("#comment"),
    setText: (node, text) => { node.text = text; },
    setElementText: (node, text) => { node.textContent = text; },
    insert: (child, parent, before) => parent.insert(child, before ?? null),
    remove: (child) => child.remove(),
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    patchProp: (node, key, _before, value) => {
        node.props[key] = value;
        if (key === "value") {
            node["_value"] = value;
            node.value = String(value ?? "");
        } else if (key === "checked") {
            node["checked"] = value === true;
        }
    },
    insertStaticContent: (text, parent, before) => {
        const node = Object.assign(new FakeNode("static"), { text });
        parent.insert(node, before ?? null);
        return [node, node];
    },
});

/** Opens a component on a page of its own. */
export function mount(component: Component, prepare: (app: App<FakeNode>) => void): { page: FakeNode; app: App<FakeNode> } {
    const page = new FakeNode("page");
    const app = createApp(component);
    prepare(app);
    app.mount(page);
    return { page, app };
}

/** The questions of BCS come up on the page itself: answered with yes, and with a name or the word where one is asked for. */
export function answeringDocument(): object {
    const body = new FakeNode("body");
    const add = body.appendChild.bind(body);
    body.appendChild = (child) => {
        add(child);
        queueMicrotask(() => {
            const nodes = child.all();
            const input = nodes.find((node) => node.tag === "input");
            if (input) {
                input.value ||= /Type ([A-Z]+) to/.exec(child.textContent)?.[1] ?? "Test";
            }
            nodes.find((node) => node.tag === "button")?.click();
        });
        return child;
    };
    return {
        body, activeElement: null, hidden: false, createElement: (tag: string) => new FakeNode(tag),
        addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    };
}

/** Lets everything that was started come to its end. */
export async function settle(): Promise<void> {
    for (let i = 0; i < 4; i++) {
        await nextTick();
        await new Promise((resolve) => { setImmediate(resolve); });
    }
}

/** Always the same numbers, so a failure comes back on the next run. */
export function dice(seed: number): (sides: number) => number {
    let state = seed;
    return (sides) => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        return Math.floor(state / 2_147_483_648 * sides);
    };
}

/**
 * A click on a switch as a browser does it: it flips first, and goes back to how it was when the click is refused,
 * whatever the page has changed on it in between.
 */
export async function tick(node: FakeNode): Promise<void> {
    const before = node["checked"] === true;
    let refused = false;
    node["checked"] = !before;
    node.fire("click", { preventDefault: () => { refused = true; } });
    await nextTick();
    if (refused) {
        node["checked"] = before;
        return;
    }
    node.fire("input");
    node.fire("change");
}

/** Switches that do not show what the page thinks they show. */
export function lyingSwitches(page: FakeNode): string[] {
    return page.all().filter((node) => node.tag === "input" && "checked" in node.props && (node["checked"] === true) !== (node.props["checked"] === true))
        .map((node) => `${String(node.props["aria-label"] ?? node.parent?.textContent.trim().slice(0, 60))}: shows ${String(node["checked"])}`);
}

/** Uses something on the page that can be used; says what it was. */
export function useSomething(page: FakeNode, roll: (sides: number) => number): string | null {
    const usable = page.all().filter((node) => node.props["disabled"] !== true && node.props["disabled"] !== ""
        && (node.handles("click") || node.handles("change") || node.handles("input")));
    const node = usable[roll(usable.length)];
    if (!node) {
        return null;
    }
    const what = `${node.tag} "${(node.textContent.trim() || String(node.props["aria-label"] ?? node.props["placeholder"] ?? "")).slice(0, 60)}"`;
    if (node.tag === "select") {
        const options = node.options;
        const option = options[roll(options.length)];
        options.forEach((other) => { other["selected"] = other === option; });
        node.value = option?.value ?? "";
        node.fire("change");
    } else if (node.tag === "input" && node.props["type"] === "checkbox") {
        void tick(node);
    } else if (node.tag === "input" || node.tag === "textarea") {
        node.value = ["", "a", "3", "Rope"][roll(4)]!;
        for (const type of ["click", "input", "change"]) {
            node.fire(type);
        }
    } else {
        node.fire("click");
    }
    return what;
}
