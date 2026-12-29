import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from './App';
import type { EmbeddedHostBridge } from './types';

export interface MountedEmbeddedApp {
  update: (playlistId: string) => void;
  unmount: () => void;
}

export function mountEmbeddedApp(
  container: HTMLElement,
  initialPlaylistId: string,
  bridge: EmbeddedHostBridge,
): MountedEmbeddedApp {
  const root: Root = createRoot(container);

  const render = (playlistId: string) => {
    root.render(
      <StrictMode>
        <App playlistId={playlistId} bridge={bridge} />
      </StrictMode>,
    );
  };

  render(initialPlaylistId);

  return {
    update: render,
    unmount: () => {
      root.unmount();
    },
  };
}
