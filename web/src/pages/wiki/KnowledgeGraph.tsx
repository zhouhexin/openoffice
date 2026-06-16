import React, { useRef, useEffect, useState, useCallback } from 'react';
import { Empty, Button } from '@arco-design/web-react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { GraphData, GraphNode, GraphEdge } from './wikiApi';

interface Props {
  graph: GraphData | null;
  onNodeClick: (path: string) => void;
}

const GROUP_COLORS: Record<string, string> = {
  concept: '#6366f1',
  entity: '#f59e0b',
  summary: '#10b981',
  other: '#6b7280',
};

function fitToView(svg: any, g: any, zoom: any, nodes: any[], width: number, height: number) {
  if (nodes.length === 0) return;
  const xs = nodes.map((d) => d.x ?? 0);
  const ys = nodes.map((d) => d.y ?? 0);
  const x0 = Math.min(...xs) - 40;
  const y0 = Math.min(...ys) - 40;
  const x1 = Math.max(...xs) + 40;
  const y1 = Math.max(...ys) + 40;
  const bw = x1 - x0 || 1;
  const bh = y1 - y0 || 1;
  const scale = Math.min(width / bw, height / bh, 2) * 0.9;
  const tx = (width - bw * scale) / 2 - x0 * scale;
  const ty = (height - bh * scale) / 2 - y0 * scale;
  import('d3-zoom').then((d3Zoom) => {
    svg.transition().duration(600).call(
      zoom.transform,
      d3Zoom.zoomIdentity.translate(tx, ty).scale(scale),
    );
  });
}

export default function KnowledgeGraph({ graph, onNodeClick }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const zoomRef = useRef<any>(null);
  const svgSelRef = useRef<any>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [nodeCount, setNodeCount] = useState(0);
  const [edgeCount, setEdgeCount] = useState(0);

  const renderGraph = useCallback(async () => {
    if (!graph || !svgRef.current || graph.nodes.length === 0) return;

    // Dynamic imports to avoid SSR issues
    const d3Force = await import('d3-force');
    const d3Selection = await import('d3-selection');
    const d3Zoom = await import('d3-zoom');
    const d3Drag = await import('d3-drag');

    const svg = d3Selection.select(svgRef.current);
    svg.selectAll('*').remove();

    const width = svgRef.current.clientWidth || 800;
    const height = svgRef.current.clientHeight || 600;

    // Create force simulation
    type SimNode = GraphNode & { x?: number; y?: number; fx?: number | null; fy?: number | null };
    type SimEdge = { source: string | SimNode; target: string | SimNode };

    const nodes: SimNode[] = graph.nodes.map((n) => ({ ...n }));
    const edges: SimEdge[] = graph.edges.map((e) => ({ ...e }));

    setNodeCount(nodes.length);
    setEdgeCount(edges.length);

    // Adaptive force parameters based on node count
    const n = nodes.length;
    const linkDist = n > 500 ? 30 : n > 200 ? 40 : n > 80 ? 50 : 80;
    const chargeStr = n > 500 ? -1500 : n > 200 ? -400 : n > 80 ? -150 : -160;
    const collisionR = n > 500 ? 20 : n > 200 ? 16 : 20;
    const clusterStr = n > 500 ? 0.008 : n > 200 ? 0.04 : n > 80 ? 0.08 : 0.12;
    const labelThreshold = n > 500 ? 2 : n > 200 ? 1 : 0;
    const maxLabelLen = n > 500 ? 6 : n > 200 ? 10 : 20;
    const truncLabel = (s: string) => s.length > maxLabelLen ? s.slice(0, maxLabelLen) + '…' : s;

    // Group clustering force — spread groups apart
    const groupCenters = new Map<string, { x: number; y: number }>();
    const groups = [...new Set(nodes.map((nd) => nd.group))];
    const angleStep = (2 * Math.PI) / Math.max(groups.length, 1);
    const clusterRadius = Math.min(width, height) * (n > 500 ? 0.35 : 0.3);
    groups.forEach((g, i) => {
      groupCenters.set(g, {
        x: width / 2 + clusterRadius * Math.cos(i * angleStep),
        y: height / 2 + clusterRadius * Math.sin(i * angleStep),
      });
    });

    const simulation = d3Force
      .forceSimulation<SimNode>(nodes)
      .force(
        'link',
        d3Force
          .forceLink<SimNode, SimEdge>(edges)
          .id((d) => d.id)
          .distance(linkDist),
      )
      .force('charge', d3Force.forceManyBody().strength(chargeStr).distanceMax(n > 500 ? 1200 : 400))
      .force('center', d3Force.forceCenter(width / 2, height / 2).strength(0.01))
      .force('collision', d3Force.forceCollide<SimNode>().radius((d) => {
        if (d.degree >= labelThreshold) {
          const labelLen = Math.min(d.label.length, maxLabelLen);
          return Math.max(collisionR, labelLen * 3 + 6);
        }
        return collisionR;
      }))
      .force('x', d3Force.forceX<SimNode>((d) => groupCenters.get(d.group)?.x ?? width / 2).strength(clusterStr))
      .force('y', d3Force.forceY<SimNode>((d) => groupCenters.get(d.group)?.y ?? height / 2).strength(clusterStr));

    // Zoom behavior
    const g = svg.append('g');
    const zoom = d3Zoom.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.02, 6])
      .on('zoom', (event) => g.attr('transform', event.transform));
    svg.call(zoom);
    zoomRef.current = zoom;
    svgSelRef.current = svg;

    // Draw edges
    const link = g
      .append('g')
      .attr('class', 'graph-links')
      .selectAll('line')
      .data(edges)
      .join('line')
      .attr('stroke', '#6b7280')
      .attr('stroke-opacity', 0.6)
      .attr('stroke-width', 1.5);

    // Draw nodes
    const node = g
      .append('g')
      .attr('class', 'graph-nodes')
      .selectAll<SVGGElement, SimNode>('g')
      .data(nodes)
      .join('g')
      .attr('cursor', 'pointer')
      .on('click', (_event, d) => onNodeClick(d.path));

    // Drag behavior
    const drag = d3Drag.drag<SVGGElement, SimNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });
    node.call(drag);

    // Node circles
    node
      .append('circle')
      .attr('r', (d) => Math.max(6, Math.min(20, 4 + d.degree * 2)))
      .attr('fill', (d) => GROUP_COLORS[d.group] || GROUP_COLORS.other)
      .attr('stroke', '#fff')
      .attr('stroke-width', 1.5);

    // Node labels — truncated, hide low-degree in large graphs, full name on hover
    node
      .append('title')
      .text((d) => d.label);
    node
      .append('text')
      .text((d) => truncLabel(d.label))
      .attr('dy', (d) => Math.max(6, Math.min(20, 4 + d.degree * 2)) + 14)
      .attr('text-anchor', 'middle')
      .attr('fill', '#d1d5db')
      .attr('font-size', '11px')
      .attr('pointer-events', 'none')
      .style('display', (d) => d.degree >= labelThreshold ? 'block' : 'none');

    // Hover highlight — also reveal labels for hovered node + neighbors
    node
      .on('mouseenter', (_event, d) => {
        const neighbors = new Set<string>();
        edges.forEach((e) => {
          const src = typeof e.source === 'string' ? e.source : (e.source as SimNode).id;
          const tgt = typeof e.target === 'string' ? e.target : (e.target as SimNode).id;
          if (src === d.id) neighbors.add(tgt);
          if (tgt === d.id) neighbors.add(src);
        });
        node.style('opacity', (n) => (n.id === d.id || neighbors.has(n.id) ? 1 : 0.2));
        node.select('text')
          .style('display', (n) =>
            (n.id === d.id || neighbors.has(n.id)) ? 'block' : (n.degree >= labelThreshold ? 'block' : 'none'),
          )
          .text((n) => (n.id === d.id || neighbors.has(n.id)) ? n.label : truncLabel(n.label));
        link.style('opacity', (l) => {
          const src = typeof l.source === 'string' ? l.source : (l.source as SimNode).id;
          const tgt = typeof l.target === 'string' ? l.target : (l.target as SimNode).id;
          return src === d.id || tgt === d.id ? 1 : 0.1;
        });
      })
      .on('mouseleave', () => {
        node.style('opacity', 1);
        node.select('text')
          .style('display', (n) => n.degree >= labelThreshold ? 'block' : 'none')
          .text((n) => truncLabel(n.label));
        link.style('opacity', 0.4);
      });

    // Simulation tick
    let tickCount = 0;
    simulation.on('tick', () => {
      link
        .attr('x1', (d) => (d.source as SimNode).x!)
        .attr('y1', (d) => (d.source as SimNode).y!)
        .attr('x2', (d) => (d.target as SimNode).x!)
        .attr('y2', (d) => (d.target as SimNode).y!);
      node.attr('transform', (d) => `translate(${d.x},${d.y})`);
      tickCount++;
    });

    // Auto fit-to-view after simulation stabilises
    simulation.on('end', () => {
      fitToView(svg, g, zoom, nodes, width, height);
    });
    // Also fit after 120 ticks in case simulation is slow
    const earlyFit = setInterval(() => {
      if (tickCount >= 120) {
        fitToView(svg, g, zoom, nodes, width, height);
        clearInterval(earlyFit);
      }
    }, 200);

    return () => { simulation.stop(); clearInterval(earlyFit); };
  }, [graph, onNodeClick]);

  const handleFitToView = useCallback(async () => {
    if (!svgRef.current || !zoomRef.current || !svgSelRef.current) return;
    const d3Zoom = await import('d3-zoom');
    const svg = svgSelRef.current;
    const g = svg.select('g');
    const zoom = zoomRef.current;
    const width = svgRef.current.clientWidth || 800;
    const height = svgRef.current.clientHeight || 600;
    // read positions from current DOM
    const nodeEls = g.selectAll('.graph-nodes g');
    const positions: { x: number; y: number }[] = [];
    nodeEls.each(function (this: SVGGElement) {
      const t = (this as SVGGElement).getAttribute('transform');
      if (t) {
        const m = t.match(/translate\(([^,]+),([^)]+)\)/);
        if (m) positions.push({ x: +m[1], y: +m[2] });
      }
    });
    if (positions.length === 0) return;
    const xs = positions.map((p) => p.x);
    const ys = positions.map((p) => p.y);
    const x0 = Math.min(...xs) - 40;
    const y0 = Math.min(...ys) - 40;
    const x1 = Math.max(...xs) + 40;
    const y1 = Math.max(...ys) + 40;
    const bw = x1 - x0 || 1;
    const bh = y1 - y0 || 1;
    const scale = Math.min(width / bw, height / bh, 2) * 0.9;
    const tx = (width - bw * scale) / 2 - x0 * scale;
    const ty = (height - bh * scale) / 2 - y0 * scale;
    svg.transition().duration(600).call(
      zoom.transform,
      d3Zoom.zoomIdentity.translate(tx, ty).scale(scale),
    );
  }, []);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    renderGraph().then((fn) => { cleanup = fn; });
    return () => cleanup?.();
  }, [renderGraph]);

  // Particle background
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;

    const particles: { x: number; y: number; vx: number; vy: number; r: number }[] = [];
    for (let i = 0; i < 60; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.3,
        vy: (Math.random() - 0.5) * 0.3,
        r: Math.random() * 1.5 + 0.5,
      });
    }

    let animId: number;
    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0 || p.x > canvas.width) p.vx *= -1;
        if (p.y < 0 || p.y > canvas.height) p.vy *= -1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(99, 102, 241, 0.3)';
        ctx.fill();
      }
      animId = requestAnimationFrame(animate);
    };
    animate();
    return () => cancelAnimationFrame(animId);
  }, []);

  if (!graph || graph.nodes.length === 0) {
    return (
      <div className="graph-empty">
        <Empty
          description={
            <div style={{ textAlign: 'center' }}>
              <p style={{ fontSize: 14, fontWeight: 500, margin: '0 0 8px' }}>暂无知识图谱数据</p>
              <p style={{ fontSize: 12, color: '#9ca3af', margin: 0, lineHeight: 1.6 }}>
                知识图谱通过 Wiki 页面中的 [[WikiLink]] 关联自动生成。<br />
                请先在「原始资料」中选择文件，点击「AI学习」生成知识页面。
              </p>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="knowledge-graph">
      <div className="graph-container">
        <canvas ref={canvasRef} className="graph-particles" />
        <svg ref={svgRef} className="graph-svg" />
        <div className="graph-toolbar">
          <button className="graph-tool-btn" title="适应窗口" onClick={handleFitToView}>
            <Maximize2 size={16} />
          </button>
          <button className="graph-tool-btn" title="放大" onClick={async () => {
            if (!svgSelRef.current || !zoomRef.current) return;
            const d3Zoom = await import('d3-zoom');
            svgSelRef.current.transition().duration(300).call(zoomRef.current.scaleBy, 1.4);
          }}>
            <ZoomIn size={16} />
          </button>
          <button className="graph-tool-btn" title="缩小" onClick={async () => {
            if (!svgSelRef.current || !zoomRef.current) return;
            const d3Zoom = await import('d3-zoom');
            svgSelRef.current.transition().duration(300).call(zoomRef.current.scaleBy, 0.7);
          }}>
            <ZoomOut size={16} />
          </button>
        </div>
        <div className="graph-hint">
          拖拽节点 · 滚轮缩放 · 点击打开 {nodeCount > 0 && `| ${nodeCount} 节点 · ${edgeCount} 连线`}
        </div>
        <div className="graph-legend">
          {Object.entries(GROUP_COLORS).map(([key, color]) => (
            <div key={key} className="legend-item">
              <span className="legend-dot" style={{ background: color }} />
              {key === 'concept' ? '概念' : key === 'entity' ? '实体' : key === 'summary' ? '摘要' : '其他'}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
