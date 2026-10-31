# Calculator

Enter an expression using the keyboard or the on-screen keypad. Calculate evaluates it; Ans inserts the last successful result in this window. Select radians or degrees for trigonometric functions. The calculator supports arithmetic, powers (`^`), remainder (`%`), scientific notation, parentheses, `pi`, `e`, `sin`, `cos`, `tan`, `sqrt`, `ln`, `log` (base 10), `abs`, and typed `exp`. Function arguments need parentheses. Angles default to radians. Results use JavaScript double-precision floating-point arithmetic; verify rounding and engineering-critical results independently.

Calculations are temporary, per window and are not saved as account files. The parser is bounded and does not execute JavaScript or access files/network. It accepts real finite results only and reports invalid expressions. The keypad supports touch; physical-device usability still requires testing. Build via `active-system/scripts/build-public-apps.py`.
