import React, { useState } from 'react';
import { Table, Tag, Button, Empty, Select } from '@arco-design/web-react';
import { RefreshCw } from 'lucide-react';
import type { WikiLog } from './wikiApi';

interface Props {
  logs: WikiLog[];
  onRefresh: () => void;
}

const OP_LABELS: Record<string, { label: string; color: string }> = {
  compile: { label: '编译', color: 'purple' },
  ingest: { label: '导入', color: 'blue' },
  query: { label: '查询', color: 'green' },
  lint: { label: '检查', color: 'orange' },
  audit: { label: '审计', color: 'red' },
};

export default function LogPanel({ logs, onRefresh }: Props) {
  const [filter, setFilter] = useState<string>('all');

  const filtered = filter === 'all' ? logs : logs.filter((l) => l.operation === filter);

  const columns = [
    {
      title: '操作',
      dataIndex: 'operation',
      width: 100,
      render: (val: string) => {
        const op = OP_LABELS[val];
        return op ? (
          <Tag color={op.color} size="small">{op.label}</Tag>
        ) : (
          <Tag size="small">{val}</Tag>
        );
      },
    },
    {
      title: '摘要',
      dataIndex: 'summary',
      ellipsis: true,
    },
    {
      title: '时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (val: string) => new Date(val).toLocaleString('zh-CN'),
    },
  ];

  return (
    <div className="log-panel">
      <div className="log-panel-toolbar">
        <Select
          value={filter}
          onChange={setFilter}
          style={{ width: 120 }}
          size="small"
        >
          <Select.Option value="all">全部操作</Select.Option>
          <Select.Option value="compile">编译</Select.Option>
          <Select.Option value="ingest">导入</Select.Option>
          <Select.Option value="query">查询</Select.Option>
          <Select.Option value="lint">检查</Select.Option>
          <Select.Option value="audit">审计</Select.Option>
        </Select>
        <Button
          type="text"
          size="small"
          icon={<RefreshCw size={14} />}
          onClick={onRefresh}
        >
          刷新
        </Button>
      </div>

      {filtered.length === 0 ? (
        <Empty description="暂无操作日志" />
      ) : (
        <Table
          columns={columns}
          data={filtered}
          rowKey="id"
          pagination={{ pageSize: 20, simple: true }}
          size="small"
          border={false}
        />
      )}
    </div>
  );
}
