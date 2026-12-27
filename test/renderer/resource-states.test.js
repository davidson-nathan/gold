import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ResourceNotice from '../../src/components/ui/ResourceNotice.vue';

describe('resource notices', () => {
  it('announces loading and provides a single retry for an initial failure', async () => {
    const wrapper = mount(ResourceNotice, {
      props: { subject: 'accounts', loading: true },
    });
    expect(wrapper.get('[role="status"]').text()).toContain('Loading accounts');
    await wrapper.setProps({
      loading: false,
      error: new Error('private account balance'),
    });
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Unable to load accounts',
    );
    expect(wrapper.text()).not.toContain('private account balance');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
    await wrapper.setProps({ loading: true });
    expect(wrapper.get('button').element.disabled).toBe(true);
    wrapper.unmount();
  });

  it('explains that a failed refresh leaves old data visible', () => {
    const wrapper = mount(ResourceNotice, {
      props: { subject: 'reports', hasData: true, error: 'failed' },
    });
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Previously loaded data is shown',
    );
    wrapper.unmount();
  });
});
