# Calculator

Enter an expression using the keyboard or the on-screen keypad. Calculate evaluates it; Ans inserts the last successful result in this window. Select radians or degrees for trigonometric functions. The calculator supports arithmetic, powers (`^`), remainder (`%`), scientific notation, parentheses, `pi`, `e`, `sin`, `cos`, `tan`, inverse `asin`, `acos`, `atan`, `sqrt`, `ln`, `log` (base 10), `abs`, and `exp` (e to the given power). The EE key enters a scientific-notation exponent: `6.02 EE - 3` means `6.02 × 10⁻³`. Inverse trigonometric results follow the selected angle unit. Function arguments need parentheses. Angles default to radians. Results use JavaScript double-precision floating-point arithmetic; verify rounding and engineering-critical results independently.

The status below the display identifies a previous result when the expression or angle unit has changed; press Calculate to evaluate the current expression. Calculations are per window. Open **Open or save calculation** to save the current expression, angle unit and result as a text note in My files, or to reopen a calculation note. Opening displays the recorded result without recalculating it and restores the Ans value that was used for the calculation; calculate again before saving. Older notes do not contain that value, so they instead set Ans to the recorded result and warn that the original is unavailable. Notes can also be opened in Text. Calculate again after changing the expression or angle unit before saving. Saving captures the calculation and destination, asks before replacement and reports conflicts. It restores the expression, angle unit, recorded answer and Ans used for that calculation, not a complete calculator session or previous Ans history. The parser is bounded and does not execute JavaScript or access files/network. It rejects nonfinite or non-real intermediate values as well as invalid final results, so an operation cannot hide a division by zero or overflow. A failed calculation leaves Ans unchanged. The keypad supports touch; physical-device usability still requires testing. Build via `active-system/scripts/build-public-apps.py`.

Tangent rejects exactly represented odd quarter turns, such as `tan(90)` in
degrees or `tan(pi/2)` in radians, where it is undefined. Nearby valid angles
are allowed but their results can be very large and sensitive to rounding.

Replacing a saved note uses a desktop confirmation. If another change reaches
the file while confirmation is open, the newer file is retained and the save
reports the conflict.

The app exposes a pending file-operation flag to the desktop. While a calculation note is being opened or saved, the desktop keeps the Calculator window open and asks the user to wait before closing or switching accounts. Once the operation finishes or fails, closing is available again. A browser or process termination can still interrupt the interface while a dispatched write is in progress; this guard cannot cancel or undo that write. If an operation never resolves, the window remains open until the connection recovers or the page is closed.

Only one folder chooser can be active at a time. Open and Save wait until it
is closed; if the path is edited while it is open, the edited path is kept and
the folder must be chosen again. Closing the window discards a late choice.

Mouse clicks on keypad keys return focus to the expression field, so a user can
continue typing on a hardware keyboard at the current cursor position. Touch
keypad taps do not force field focus or summon the on-screen keyboard. Keyboard
navigation to keypad buttons still retains button focus. Desktop and
emulated-phone checks passed; physical touch remains unverified.
