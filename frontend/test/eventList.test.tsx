import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { EventList } from '../src/components/EventList';
import { FIXTURE_EVENTS as MOCK_EVENTS } from './fixtures';

describe('EventList', () => {
  it('renders different action detail shapes', () => {
    render(<EventList events={MOCK_EVENTS} />);

    // 19 条 mock 事件覆盖全部 17 种 action 类型
    expect(screen.getAllByRole('listitem')).toHaveLength(MOCK_EVENTS.length);
    for (const label of ['新增', '修改', '删除', '重命名', '提交', '推送', '拉取', '获取', '合并', '分支', '标签', '云端推送', 'PR 开启', 'PR 合并', 'PR 关闭', 'Issue 开启', 'Issue 关闭']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    const rename = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000004'));
    expect(rename.getByText('src/index.ts → src/main.ts')).toBeInTheDocument();
    expect(rename.getByText('相似度：98%')).toBeInTheDocument();

    const commit = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000005'));
    expect(commit.getByText('提交')).toBeInTheDocument();
    expect(commit.getByText('feat: add event store')).toBeInTheDocument();
    expect(commit.getByText('作者：alice')).toBeInTheDocument();
    expect(commit.getByText('分支：main')).toBeInTheDocument();
    expect(commit.getByText('3 个文件，+120 / -8')).toBeInTheDocument();
    expect(commit.getByText('a1b2c3d…')).toBeInTheDocument();

    const fetchEvent = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000008'));
    expect(fetchEvent.getByText('获取')).toBeInTheDocument();
    expect(fetchEvent.getByText('分支：main')).toBeInTheDocument();

    const addBinary = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000012'));
    expect(addBinary.getByText('assets/logo.png')).toBeInTheDocument();
    expect(addBinary.getByText('二进制')).toBeInTheDocument();

    const cloudPush = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000014'));
    expect(cloudPush.getByText('云端推送')).toBeInTheDocument();
    expect(cloudPush.getByText('引用：refs/heads/main')).toBeInTheDocument();
    expect(cloudPush.getByText('1 个提交')).toBeInTheDocument();
    expect(cloudPush.getByText('推送者：bob')).toBeInTheDocument();
    expect(cloudPush.getByText('来源：github')).toBeInTheDocument();

    const prOpen = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000015'));
    expect(prOpen.getByText('#12 Add widget exporter')).toBeInTheDocument();
    expect(prOpen.getByText('作者：bob')).toBeInTheDocument();
    const prLink = prOpen.getByRole('link', { name: '查看链接' });
    expect(prLink).toHaveAttribute('href', 'https://github.com/acme/widgets/pull/12');
    expect(prLink).toHaveAttribute('target', '_blank');

    const issueClose = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000019'));
    expect(issueClose.getByText('Issue 关闭')).toBeInTheDocument();
    expect(issueClose.getByText('#3 Fix broken link')).toBeInTheDocument();
    expect(issueClose.getByText('来源：gitlab')).toBeInTheDocument();
    expect(issueClose.getByRole('link', { name: '查看链接' })).toHaveAttribute(
      'href',
      'https://gitlab.com/acme/docs/-/issues/3',
    );

    const push = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000007'));
    expect(push.getByText('2 个提交')).toBeInTheDocument();
    const branch = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000006'));
    expect(branch.getByText('引用：feature/watch')).toBeInTheDocument();
    expect(branch.getByText('创建')).toBeInTheDocument();
    const tag = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000011'));
    expect(tag.getByText('引用：v0.1.0')).toBeInTheDocument();
    const issueOpen = within(screen.getByTestId('event-aaaaaaaa-aaaa-4aaa-8aaa-000000000018'));
    expect(issueOpen.getByText('#7 Support private repos')).toBeInTheDocument();
  });

  it('renders empty and loading states', () => {
    const { rerender } = render(<EventList events={[]} emptyText="没有事件" />);
    expect(screen.getByText('没有事件')).toBeInTheDocument();
    rerender(<EventList events={[]} loading />);
    expect(screen.getByText('加载中…')).toBeInTheDocument();
    rerender(<EventList events={[]} error="boom" />);
    expect(screen.getByRole('alert')).toHaveTextContent('加载失败：boom');
  });

  it('renders data-tone, lucide icon and density for all 17 actions', () => {
    const { container } = render(<EventList events={MOCK_EVENTS} />);
    const list = screen.getByRole('list', { name: '事件列表' });
    expect(list).toHaveAttribute('data-density', 'comfortable');

    const expectations: Array<[string, string, string]> = [
      ['000000000001', 'add', 'lucide-file-plus'],
      ['000000000002', 'modify', 'lucide-file-pen'],
      ['000000000003', 'delete', 'lucide-trash-2'],
      ['000000000004', 'rename', 'lucide-arrow-right-left'],
      ['000000000005', 'git', 'lucide-git-commit'],
      ['000000000006', 'git', 'lucide-git-branch'],
      ['000000000007', 'git', 'lucide-git-branch'],
      ['000000000008', 'git', 'lucide-download'],
      ['000000000009', 'git', 'lucide-git-pull-request'],
      ['000000000010', 'git', 'lucide-git-merge'],
      ['000000000011', 'git', 'lucide-tag'],
      ['000000000014', 'cloud', 'lucide-cloud-upload'],
      ['000000000015', 'cloud', 'lucide-git-pull-request'],
      ['000000000016', 'cloud', 'lucide-git-merge'],
      ['000000000017', 'cloud', 'lucide-git-pull-request-closed'],
      ['000000000018', 'cloud', 'lucide-circle-dot'],
      ['000000000019', 'cloud', 'lucide-circle-check'],
    ];
    for (const [suffix, tone, iconClass] of expectations) {
      const item = screen.getByTestId(`event-aaaaaaaa-aaaa-4aaa-8aaa-${suffix}`);
      expect(item).toHaveAttribute('data-tone', tone);
      expect(item.querySelector(`svg.${iconClass}`)).not.toBeNull();
    }
    const tones = new Set(
      Array.from(container.querySelectorAll('[data-tone]')).map((element) =>
        element.getAttribute('data-tone'),
      ),
    );
    expect(tones).toEqual(new Set(['add', 'modify', 'delete', 'rename', 'git', 'cloud']));
  });
});
