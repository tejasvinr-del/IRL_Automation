import { generateMapping } from './mapping/generate.js';

self.onmessage = async ({ data: { files } }) => {
  try {
    const { artifacts, bundle, report } = await generateMapping(files, {
      status: message => self.postMessage({ type: 'status', message }),
      log: message => self.postMessage({ type: 'log', message }),
    });
    self.postMessage({ type: 'result', artifacts, bundle, report },
      [...artifacts, bundle].map(file => file.data.buffer));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: 'error', message });
  }
};
