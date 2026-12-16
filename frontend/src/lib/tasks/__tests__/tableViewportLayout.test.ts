import assert from "node:assert/strict";
import test from "node:test";
import {
  appShellViewportLockClasses,
  projectDetailsBelowTableClasses,
} from "../tableViewportLayout";

test("locked viewport page classes prevent document scroll", () => {
  const locked = appShellViewportLockClasses(true);
  assert.match(locked.page, /\bh-dvh\b/);
  assert.match(locked.page, /\boverflow-hidden\b/);
  assert.match(locked.page, /\bflex\b/);
  assert.match(locked.page, /\bflex-col\b/);
  assert.doesNotMatch(locked.page, /\bmin-h-screen\b/);
  assert.doesNotMatch(locked.page, /\boverflow-visible\b/);
});

test("locked viewport main classes fill remaining height without page overflow", () => {
  const locked = appShellViewportLockClasses(true);
  assert.match(locked.main, /\bflex-1\b/);
  assert.match(locked.main, /\bmin-h-0\b/);
  assert.match(locked.main, /\boverflow-hidden\b/);
  assert.match(locked.main, /\bflex-col\b/);
});

test("unlocked viewport keeps normal page scroll classes", () => {
  const unlocked = appShellViewportLockClasses(false);
  assert.match(unlocked.page, /\bmin-h-screen\b/);
  assert.match(unlocked.page, /\boverflow-visible\b/);
  assert.doesNotMatch(unlocked.main, /\boverflow-hidden\b/);
});

test("project details under locked table shrinks table instead of scrolling page", () => {
  const locked = projectDetailsBelowTableClasses(true);
  assert.match(locked, /\bshrink-0\b/);
  assert.match(locked, /\boverflow-y-auto\b/);
  assert.match(locked, /\bmax-h-/);

  const unlocked = projectDetailsBelowTableClasses(false);
  assert.equal(unlocked, "");
});
