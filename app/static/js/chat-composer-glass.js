/* Neutral displacement maps for the rounded glass edges in the chat. */
(function () {
    'use strict';

    if (!window.ResizeObserver ||
        !CSS.supports('backdrop-filter', 'url("#chatComposerRefraction")')) return;

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;

    const bevel = 16;
    const neutral = 128;

    function drawLensMap(width, height, radius) {
        const density = Math.min(1, 512 / width);
        canvas.width = Math.max(1, Math.round(width * density));
        canvas.height = Math.max(1, Math.round(height * density));
        const map = context.createImageData(canvas.width, canvas.height);
        const halfWidth = width / 2;
        const halfHeight = height / 2;

        for (let row = 0; row < map.height; row += 1) {
            const y = (row + 0.5) * height / map.height - halfHeight;
            const edgeY = Math.abs(y) - halfHeight + radius;
            const bottomWeight = Math.max(0, 1 - (halfHeight - y) / (radius + bevel));
            const edgeWidth = bevel + 6 * bottomWeight;
            for (let column = 0; column < map.width; column += 1) {
                const x = (column + 0.5) * width / map.width - halfWidth;
                const edgeX = Math.abs(x) - halfWidth + radius;
                const offset = (row * map.width + column) * 4;
                map.data[offset] = neutral;
                map.data[offset + 1] = neutral;
                map.data[offset + 3] = 255;

                const curveX = Math.max(0, edgeX);
                const curveY = Math.max(0, edgeY);
                const curve = Math.hypot(curveX, curveY);
                const depth = radius - curve - Math.min(0, Math.max(edgeX, edgeY));
                if (depth < 0 || depth >= edgeWidth) continue;

                // Let the lower bevel bend the backdrop more strongly than the upper rim.
                const strength = (55 + 63 * bottomWeight) * (1 - depth / edgeWidth) ** 2;
                const normalX = curve ? curveX / curve : Number(edgeX > edgeY);
                const normalY = curve ? curveY / curve : Number(edgeY >= edgeX);
                map.data[offset] -= Math.sign(x) * normalX * strength;
                map.data[offset + 1] -= Math.sign(y) * normalY * strength;
            }
        }

        context.putImageData(map, 0, 0);
        return canvas.toDataURL();
    }

    function observeGlass(surfaceId, lensMapId) {
        const surface = document.getElementById(surfaceId);
        const lensMap = document.getElementById(lensMapId);
        if (!surface || !lensMap) return;

        let currentSize = '';
        const observer = new ResizeObserver(() => {
            const width = surface.clientWidth;
            const height = surface.clientHeight;
            if (!width || !height) return;

            const radius = Math.min(parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 0, width / 2, height / 2);
            const size = [width, height, radius].join(':');
            if (size === currentSize) return;

            lensMap.setAttribute('href', drawLensMap(width, height, radius));
            surface.classList.add('has-chat-glass-refraction');
            currentSize = size;
        });
        observer.observe(surface);
    }

    observeGlass('composerInner', 'chatComposerLensMap');
    observeGlass('chatAsstPanel', 'chatAssistantLensMap');
})();
