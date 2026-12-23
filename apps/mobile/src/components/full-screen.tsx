// eslint-disable-next-line no-restricted-imports -- the one place that wraps it
import { Modal, type ModalProps } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

/**
 * A page of its own over the app. iOS puts a modal in a separate window, out of reach of the
 * app's SafeAreaProvider: without this second one a SafeAreaView inside it adds no space, and
 * the title sits under the clock and the Dynamic Island.
 */
export function FullScreen({ children, ...props }: ModalProps) {
  return (
    <Modal {...props}>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </Modal>
  );
}
