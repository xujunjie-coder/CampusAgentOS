/* Normalize empty date hints while retaining native date editing and pickers. */
(function () {
    'use strict';
    // Open the native calendar from anywhere inside a date field.
    document.addEventListener('click', function (event) {
        var input = event.target;
        if (!(input instanceof HTMLInputElement) ||
            !input.matches('.admin-layout input[type="date"]') ||
            input.disabled || input.readOnly || typeof input.showPicker !== 'function') return;
        try {
            input.showPicker();
        } catch (error) {
            // Keep native editing available when the browser disallows showPicker.
        }
    });
    var valueProperty = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    document.querySelectorAll('.admin-layout input[type="date"]').forEach(function (input) {
        function sync() {
            input.classList.toggle('admin-date-empty', !input.value);
        }
        // Filters also fill and clear dates through JavaScript.
        Object.defineProperty(input, 'value', {
            configurable: true,
            get: function () { return valueProperty.get.call(this); },
            set: function (value) { valueProperty.set.call(this, value); sync(); }
        });
        ['input', 'change', 'blur'].forEach(function (event) {
            input.addEventListener(event, sync);
        });
        if (input.form) input.form.addEventListener('reset', function () { setTimeout(sync, 0); });
        sync();
    });
}());
