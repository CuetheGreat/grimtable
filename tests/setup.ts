import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Component-render tests (tests/ui/*.test.tsx) mount into a shared jsdom document and some
// portal into document.body. RTL auto-cleans when it detects a global `afterEach`, but make the
// convention explicit so a portalled OverlayPanel is always torn down between tests.
afterEach(cleanup);
