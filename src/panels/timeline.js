import { historyView } from './history.js';

/** /timeline panel: the public server archive. */
export default {
  id: 'timeline',
  public: true,
  async render({ ctx, params }) {
    return historyView({ ctx, params, view: 'server' });
  },
};
