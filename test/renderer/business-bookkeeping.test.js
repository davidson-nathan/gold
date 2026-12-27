import { describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import NewBookDialog from '../../src/components/books/NewBookDialog.vue';
import DocumentEditor from '../../src/views/business/DocumentEditor.vue';

const api = vi.hoisted(() => ({ business: { preview: vi.fn() } }));
vi.mock('../../src/api/index.js', () => ({ default: api }));

describe('business entry', () => {
  it('creates an isolated business book with the selected template', async () => {
    const wrapper = mount(NewBookDialog, { props: { open: true } });
    await wrapper.findAll('select')[0].setValue('business');
    await wrapper.get('[data-field="name"] input').setValue('Shop');
    await wrapper.findAll('select')[2].setValue('retail');
    await wrapper.get('[data-action="create"]').trigger('click');
    expect(wrapper.emitted('submit')[0][0]).toMatchObject({
      name: 'Shop',
      bookType: 'business',
      templateId: 'retail',
      source: { type: 'empty' },
    });
    wrapper.unmount();
  });

  it('previews a sale and keeps the entered draft after a server error', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { template: '<div />' } }],
    });
    await router.push('/');
    const business = {
      openingDate: '2026-01-01',
      fields: [],
      fieldHistory: [],
      accounts: [{ id: 'cash', name: 'Cash', active: true, role: 'cash' }],
      contacts: [],
      items: [],
      streams: [{ id: 'main', name: 'Main', active: true }],
      capabilities: [],
    };
    const wrapper = mount(DocumentEditor, {
      props: { business, currency: 'USD', kind: 'sale' },
      global: { plugins: [router] },
    });
    const label = wrapper
      .findAll('label')
      .find((l) => l.text() === 'Description');
    await label.get('input').setValue('Coffee');
    api.business.preview.mockResolvedValue({
      entries: [
        {
          id: 'preview',
          lines: [{ accountId: 'cash', debit: 100, credit: 0 }],
        },
      ],
    });
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Preview posting')
      .trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Journal preview');
    await wrapper.setProps({ serverError: 'Posting failed' });
    expect(wrapper.text()).toContain('Posting failed');
    expect(label.get('input').element.value).toBe('Coffee');
    wrapper.unmount();
  });
});
