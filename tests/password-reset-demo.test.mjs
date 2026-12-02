import test from 'node:test';
import assert from 'node:assert/strict';
import { React, act, domHarness, loadSource } from './helpers/tsx-harness.mjs';

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

function accountHarness() {
  const initialized = [];
  const sent = [];
  const toasts = [];
  const { AccountSettingsView } = loadSource('../../components/AccountSettingsView.tsx', {
    react: React,
    '@/lib/firebase': {
      initializeFirebase: async () => { initialized.push(true); return { auth: {} }; },
    },
    '@/lib/backup': {
      exportClinicBackup: async () => ({ documentCount: 0, collectionCount: 0 }),
    },
    'firebase/auth': {
      sendPasswordResetEmail: async (_auth, email) => { sent.push(email); },
    },
  });
  return { ...domHarness(), AccountSettingsView, initialized, sent, toasts };
}

function resetButton(document) {
  const button = [...document.querySelectorAll('button')]
    .find(element => element.textContent.includes('Send Password Reset Email'));
  assert.ok(button, 'Expected the password reset button');
  return button;
}

function invokeClick(button) {
  // A disabled control does not dispatch browser events, so call the handler
  // React attached in order to prove it refuses the demo itself.
  const props = Object.keys(button).find(key => key.startsWith('__reactProps$'));
  assert.ok(props, 'Expected React props on the button');
  return button[props].onClick({ currentTarget: button });
}

test('offline demo account settings disable password reset before Firebase initialization', async () => {
  const app = accountHarness();
  const props = {
    clinicId: 'demo-clinic', clinicName: 'Demo Clinic', role: null,
    email: 'admin@binanvet.com', displayName: 'Demo Clinic', isDemo: true,
    onRenameClinic: async () => {}, triggerToast: message => app.toasts.push(message),
  };
  try {
    await act(async () => app.root.render(React.createElement(app.AccountSettingsView, props)));
    const button = resetButton(app.window.document);
    assert.equal(button.disabled, true, 'The reset action is not offered in the offline demo');

    // Prove the handler itself refuses even if a caller tries to invoke it.
    await act(async () => { await invokeClick(button); });
    await settle();
    assert.deepEqual(app.initialized, [], 'The demo never initializes Firebase');
    assert.deepEqual(app.sent, [], 'The demo never requests a reset email');
    assert.match(app.toasts.at(-1), /offline demo/i);

    await act(async () => app.root.render(React.createElement(app.AccountSettingsView, { ...props, isDemo: false })));
    await act(async () => resetButton(app.window.document).click());
    await settle();
    assert.deepEqual(app.initialized, [true], 'A real clinic still uses Firebase');
    assert.deepEqual(app.sent, ['admin@binanvet.com']);
  } finally {
    await app.close();
  }
});

test('the login reset form refuses the built-in demo account before Firebase initialization', async () => {
  const app = domHarness();
  const initialized = [];
  const { LoginScreen } = loadSource('../../components/LoginScreen.tsx', {
    react: React,
    '@/components/ThemeSelector': { ThemeSelector: () => null },
    '@/lib/invitation-verification': { sendInvitationVerification: async () => {} },
    '@/lib/firebase': {
      initializeFirebase: async () => { initialized.push(true); return { auth: {} }; },
    },
    'firebase/auth': {
      sendPasswordResetEmail: async () => assert.fail('The demo account must not request a reset email'),
      signInWithEmailAndPassword: async () => assert.fail('No sign-in expected'),
    },
  });
  const { document, HTMLInputElement, Event } = app.window;
  const click = text => act(async () => {
    const button = [...document.querySelectorAll('button')].find(element => element.textContent === text);
    assert.ok(button, `Expected ${text} button`);
    button.click();
  });
  try {
    await act(async () => app.root.render(React.createElement(LoginScreen, { onLoginSuccess: () => assert.fail('Reset does not sign in') })));
    await act(async () => {
      const input = document.getElementById('loginEmail');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Admin@BinanVet.com');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Forgot password?');
    await click('Send reset link');
    await settle();
    assert.deepEqual(initialized, []);
    assert.match(document.querySelector('[role="alert"]').textContent, /offline demo/i);
  } finally {
    await app.close();
  }
});
