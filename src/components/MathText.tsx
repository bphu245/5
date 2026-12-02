import katex from 'katex';
import 'katex/dist/katex.min.css';
import React, { useMemo } from 'react';

interface MathTextProps {
  text: string;
  className?: string;
}

interface TextSegment {
  type: 'text' | 'inline' | 'display';
  value: string;
}

const MATH_TOKEN_REGEX = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\n])+?\$)/g;

function splitMathSegments(input: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of input.matchAll(MATH_TOKEN_REGEX)) {
    const full = match[0];
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ type: 'text', value: input.slice(lastIndex, start) });
    }
    if (full.startsWith('$$') && full.endsWith('$$')) {
      segments.push({ type: 'display', value: full.slice(2, -2) });
    } else if (full.startsWith('\\[') && full.endsWith('\\]')) {
      segments.push({ type: 'display', value: full.slice(2, -2) });
    } else if (full.startsWith('\\(') && full.endsWith('\\)')) {
      segments.push({ type: 'inline', value: full.slice(2, -2) });
    } else if (full.startsWith('$') && full.endsWith('$')) {
      segments.push({ type: 'inline', value: full.slice(1, -1) });
    } else {
      segments.push({ type: 'text', value: full });
    }
    lastIndex = start + full.length;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', value: input.slice(lastIndex) });
  }

  return segments;
}

export const MathText: React.FC<MathTextProps> = ({ text, className = '' }) => {
  const rendered = useMemo(() => {
    if (!text) return [];
    const segments = splitMathSegments(text);
    return segments.map((seg, idx) => {
      if (seg.type === 'text') {
        return (
          <React.Fragment key={idx}>
            {seg.value.split('\n').map((line, lIdx, arr) => (
              <React.Fragment key={lIdx}>
                {line}
                {lIdx < arr.length - 1 && <br />}
              </React.Fragment>
            ))}
          </React.Fragment>
        );
      }

      const displayMode = seg.type === 'display';
      try {
        const html = katex.renderToString(seg.value.trim(), {
          displayMode,
          throwOnError: false,
          strict: false,
        });
        return (
          <span
            key={idx}
            className={displayMode ? 'block my-2 overflow-x-auto' : 'inline-block align-baseline'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      } catch {
        return <span key={idx}>{seg.value}</span>;
      }
    });
  }, [text]);

  return <span className={className}>{rendered}</span>;
};
