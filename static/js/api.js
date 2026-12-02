// Thin blind REST API client for Sign It Together v1

export function createApiClient(basePath = '') {
  const prefix = basePath.replace(/\/$/, '');

  async function request(path, options = {}) {
    const res = await fetch(`${prefix}${path}`, options);
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data.detail) {
          detail = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
        }
      } catch {
        // Ignore JSON parse error
      }
      const err = new Error(detail);
      err.status = res.status;
      throw err;
    }
    return res;
  }

  return {
    async createCard(adminHash, metaCipher) {
      const res = await request('/api/v1/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_hash: adminHash, meta_cipher: metaCipher }),
      });
      return res.json();
    },

    async getCard(cardId, adminToken = '') {
      const headers = {};
      if (adminToken) headers['X-Admin-Token'] = adminToken;
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}`, { headers });
      return res.json();
    },

    async patchCard(cardId, adminToken, body) {
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken,
        },
        body: JSON.stringify(body),
      });
      return res.json();
    },

    async deleteCard(cardId, adminToken) {
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}`, {
        method: 'DELETE',
        headers: { 'X-Admin-Token': adminToken },
      });
      return res.json();
    },

    async putCover(cardId, adminToken, encryptedBytes) {
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/cover`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Admin-Token': adminToken,
        },
        body: encryptedBytes,
      });
      return res.json();
    },

    async deleteCover(cardId, adminToken) {
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/cover`, {
        method: 'DELETE',
        headers: { 'X-Admin-Token': adminToken },
      });
      return res.json();
    },

    async getCoverBytes(coverUrl) {
      const res = await fetch(coverUrl);
      if (!res.ok) return null;
      return new Uint8Array(await res.arrayBuffer());
    },

    async createSignature(cardId, payloadCipher, editHash, adminToken = '') {
      const headers = { 'Content-Type': 'application/json' };
      if (adminToken) headers['X-Admin-Token'] = adminToken;
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/signatures`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ payload_cipher: payloadCipher, edit_hash: editHash }),
      });
      return res.json();
    },

    async patchSignature(cardId, sigId, payloadCipher, { adminToken = '', editToken = '' } = {}) {
      const headers = { 'Content-Type': 'application/json' };
      if (adminToken) headers['X-Admin-Token'] = adminToken;
      if (editToken) headers['X-Edit-Token'] = editToken;
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/signatures/${sigId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ payload_cipher: payloadCipher }),
      });
      return res.json();
    },

    async batchSignatures(cardId, adminToken, items) {
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/signatures/batch`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken,
        },
        body: JSON.stringify({ items }),
      });
      return res.json();
    },

    async deleteSignature(cardId, sigId, { adminToken = '', editToken = '' } = {}) {
      const headers = {};
      if (adminToken) headers['X-Admin-Token'] = adminToken;
      if (editToken) headers['X-Edit-Token'] = editToken;
      const res = await request(`/api/v1/cards/${encodeURIComponent(cardId)}/signatures/${sigId}`, {
        method: 'DELETE',
        headers,
      });
      return res.json();
    },
  };
}
