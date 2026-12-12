import { Component, type ReactNode } from 'react';
import { t } from '@outpost/i18n';
import { Notice } from './notice';

/**
 * Catches a render failure below it, such as a lazily loaded native module that
 * is missing from this build, and shows the usual "something went wrong" line.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <Notice tone="danger" message={t('errors.generic')} />
    ) : (
      this.props.children
    );
  }
}
