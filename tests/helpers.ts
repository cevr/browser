import { BrowserServiceTest, type BrowserServiceImpl } from "../src/services/BrowserService.js"

export const createTestService = (overrides: Partial<BrowserServiceImpl> = {}) =>
  BrowserServiceTest(overrides)
