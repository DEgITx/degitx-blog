import katex from 'katex';

/**
 * $$…$$ -> KaTeX HTML at build time, with MathML alongside it for screen readers.
 *
 * Posts with a formula are flagged through `hasMath` in the rendered
 * frontmatter, so only those pages load the KaTeX stylesheet and fonts.
 * A formula that does not parse fails the build.
 */
export function math() {
  const render = (displayMode) => (node, ctx) => {
    let value;
    try {
      value = katex.renderToString(node.value, { displayMode, throwOnError: true });
    } catch (error) {
      const where = ctx.fileURL?.pathname.split('/').pop() ?? 'post';
      throw new Error(`Invalid formula in ${where}: ${error.message}`);
    }
    if (ctx.data.astro) ctx.data.astro.frontmatter.hasMath = true;
    ctx.replaceNode(node, { type: 'html', value });
  };

  return { name: 'math', math: render(true), inlineMath: render(false) };
}
