import { app, dialog } from 'electron';

// The previous startup treated cached, locally decoded tokens as device
// authorization. No enrollment, observation, custom URI handling or command
// delivery until the gateway can issue and revoke a bound device grant.
app.whenReady().then(async () => {
  try {
    await dialog.showMessageBox({
      type: 'info',
      title: 'Lattice Relay',
      message: 'Device pairing is paused',
      detail: 'Relay will close without collecting device context or running commands. Your saved credentials will stay on this device.',
      buttons: ['Close'],
    });
  } finally {
    app.quit();
  }
}).catch(() => app.quit());
