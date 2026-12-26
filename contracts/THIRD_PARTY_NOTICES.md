# Third-party code

- **kleros-x402**: the early release, release after the review period and case facts in `src/SprintEscrow.sol`, and the juror files in `template/`, are modelled on `KlerosCaptureAuthorizer` from https://github.com/kleros/kleros-x402. Its licence:

  > MIT License
  > 
  > Copyright (c) 2026 Kleros
  > 
  > Permission is hereby granted, free of charge, to any person obtaining a copy
  > of this software and associated documentation files (the "Software"), to deal
  > in the Software without restriction, including without limitation the rights
  > to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  > copies of the Software, and to permit persons to whom the Software is
  > furnished to do so, subject to the following conditions:
  > 
  > The above copyright notice and this permission notice shall be included in all
  > copies or substantial portions of the Software.
  > 
  > THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  > IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  > FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  > AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  > LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  > OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  > SOFTWARE.

- **ERC-792 and ERC-1497**: `src/interfaces/IKlerosV1.sol` writes out the function and event signatures of these open standards.
- **OpenZeppelin Contracts 5.6.1** and **forge-std 1.18.0**: installed by npm, not copied. Both have their own licences.
