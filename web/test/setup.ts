// Runs before each test file. jsdom doesn't lay pages out, so it has no scrolling to call.
import { vi } from 'vitest';

// Newer browsers return a promise from scrollTo, so an effect must not return it (issue #183).
window.scrollTo = vi.fn(() => Promise.resolve()) as unknown as typeof window.scrollTo;
Element.prototype.scrollIntoView = vi.fn();
