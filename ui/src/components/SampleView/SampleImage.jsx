/* eslint-disable jsx-a11y/control-has-associated-label */
/* eslint-disable sonarjs/no-duplicate-string */
import React from 'react';
import { Dropdown } from 'react-bootstrap';
import { HW_STATE } from '../../constants';
import {
  makePoints,
  makeTwoDPoints,
  makeLines,
  makeScanLine,
  makeAxesTriad,
  makeImageOverlay,
  makeCentringHorizontalLine,
  makeCentringVerticalLine,
} from './shapes';
import DrawGridPlugin from './DrawGridPlugin';
import {
  currentDelay,
  moving,
  positionAt,
  takeReceivedCount,
} from './overlayMotion';
import SampleControls from '../SampleControls/SampleControls';
import GridForm from './GridForm';
import 'fabric';

import { JSMpeg } from './jsmpeg.min.js';

// Plain mouse-wheel rotation on the OAV camera (no modifier key), asymmetric by
// design. Counter-clockwise on screen = decreasing omega.
const WHEEL_ROTATE_CCW_DEG = 90; // scroll down -> 90 deg counter-clockwise
const WHEEL_ROTATE_CW_DEG = 30; // scroll up -> 30 deg clockwise

// A new canvas for every JSMpeg player. The WebGL renderer's destroy() loses
// the canvas's WebGL context *and* removes the canvas from the page, so a
// player created on the previous canvas gets a dead context and its shader
// compile throws `Error(gl.getShaderInfoLog(shader))`, i.e. "Error: null": the
// sample view crashed on every camera switch.
function newVideoCanvas(holder, style) {
  holder.querySelector('#sample-img')?.remove();
  const canvas = document.createElement('canvas');
  canvas.id = 'sample-img';
  canvas.className = 'img';
  // Keep the size drawCanvas gave the previous one until it runs again.
  canvas.style.cssText = style;
  holder.append(canvas);
  return canvas;
}

const { fabric } = window;
fabric.Group.prototype.hasControls = false;
fabric.Group.prototype.hasBorders = false;
// fabric 5.x sets ctx.textBaseline = 'alphabetical' (invalid; the browser
// warns on every text draw). Same method, correct value.
fabric.Text.prototype._setTextStyles = function setTextStyles(
  ctx,
  charStyle,
  forMeasuring,
) {
  ctx.textBaseline = 'alphabetic';
  if (this.path) {
    ctx.textBaseline =
      { center: 'middle', ascender: 'top', descender: 'bottom' }[
        this.pathAlign
      ] || ctx.textBaseline;
  }
  ctx.font = this._getFontDeclaration(charStyle, forMeasuring);
};

// Props the container derives anew on every render (from `shapes`), and the
// whole hardware object map (any value anywhere changes it): not compared when
// deciding to redraw the overlay. The omega value (the axes triad) is.
const NOT_DRAWN_PROPS = new Set([
  'points',
  'twoDPoints',
  'lines',
  'grids',
  'selectedGrids',
  'hardwareObjects',
]);

// Kept free under the video for the chat and log row (its 14rem minimum plus
// the grid gap and padding, see SampleViewContainer.module.css), and the
// smallest video worth fitting to the window height at all
const BELOW_VIDEO_PX = 16 * 16;
const MIN_VIDEO_HEIGHT_PX = 200;
// While shapes slide (overlayMotion.js), about 30 frames a second
const MOTION_FRAME_MS = 33;

// The shapes as drawn now: positions interpolated between the server samples
// (see overlayMotion.js), everything else from the props
function shapesAt(shapes, now) {
  return Object.fromEntries(
    Object.entries(shapes).map(([id, shape]) => {
      const p = positionAt(id, now);
      return [
        id,
        p
          ? {
              ...shape,
              screenCoord: p.screenCoord,
              fade: p.fade ?? shape.fade,
              state: p.state ?? shape.state,
            }
          : shape,
      ];
    }),
  );
}

function omegaValue(props) {
  const omegaProps = props.uiproperties.sample_view.components.find(
    (c) => c.role === 'omega',
  );
  return props.hardwareObjects[omegaProps?.attribute]?.value;
}

// eslint-disable-next-line react/no-unsafe
export default class SampleImage extends React.Component {
  constructor(props) {
    super(props);
    this.onMouseUp = this.onMouseUp.bind(this);
    this.onMouseMove = this.onMouseMove.bind(this);
    this.leftClick = this.leftClick.bind(this);
    this.rightClick = this.rightClick.bind(this);
    this.setImageRatio = this.setImageRatio.bind(this);
    this.keyDown = this.keyDown.bind(this);
    this.keyUp = this.keyUp.bind(this);
    this.wheel = this.wheel.bind(this);
    this.goToBeam = this.goToBeam.bind(this);
    this.setHCellSpacing = this.setHCellSpacing.bind(this);
    this.setVCellSpacing = this.setVCellSpacing.bind(this);
    this.setGridOverlayOpacity = this.setGridOverlayOpacity.bind(this);
    this.getGridOverlayOpacity = this.getGridOverlayOpacity.bind(this);
    this.saveGrid = this.saveGrid.bind(this);
    this.configureGrid = this.configureGrid.bind(this);
    this.updateGridResults = this.updateGridResults.bind(this);
    this.selectedGrid = this.selectedGrid.bind(this);
    this.initJSMpeg = this.initJSMpeg.bind(this);
    this.onVisibilityChange = this.onVisibilityChange.bind(this);
    this.centringMessage = this.centringMessage.bind(this);
    this.selectShape = this.selectShape.bind(this);
    this.deSelectShape = this.deSelectShape.bind(this);
    this.clearSelection = this.clearSelection.bind(this);
    this.selectShapeEvent = this.selectShapeEvent.bind(this);
    this.clearSelectionEvent = this.clearSelectionEvent.bind(this);
    this.toggleGridVisibility = this.toggleGridVisibility.bind(this);
    this.canvas = {};
    this.drawGridPlugin = new DrawGridPlugin();
    this.drawGridPlugin.setGridResultFormat(props.meshResultFormat);
    this._keyPressed = null;
    this.gridStarted = false;
    this.girdOrigin = null;
    this.lineGroup = null;
    this.player = null;
    this.centringCross = [];
    this.removeShapes = this.removeShapes.bind(this);
    this.renderSampleView = this.renderSampleView.bind(this);
    // The fabric group of each grid with what it was built from: a grid that
    // only moved (a mesh being rastered) is translated, not rebuilt
    this.gridGroups = new Map();
    this.renderFrame = null;
    this.lastDrawn = -Infinity;
    // Resize callbacks pass an event / entries: always fit to the current props
    this.onResize = () => this.setImageRatio();
    this.onVideoDecode = this.onVideoDecode.bind(this);
    // The menu under a point's label: the point of a manual 3-click
    // centring gets it until used, and a right-click on a point opens it
    this.pointMenuRef = React.createRef();
    this.pointIds = new Set(Object.keys(props.points || {})); // last seen
    this.state = { menuPointId: null };
  }

  componentDidMount() {
    // Create fabric and set image background to sample
    this.canvas = new fabric.Canvas('canvas', {
      // crosshair only in a click mode, see componentDidUpdate
      defaultCursor: 'default',
      altSelectionKey: 'altKey',
      selectionKey: 'ctrlKey',
      preserveObjectStacking: true,
    });

    this.drawGridPlugin.canvas = this.canvas;

    // Bind leftClick to function
    this.canvas.on('mouse:down', this.leftClick);
    this.canvas.on('mouse:move', this.onMouseMove);
    this.canvas.on('mouse:up', this.onMouseUp);
    /*  */
    this.canvas.on('selection:created', this.selectShapeEvent);
    this.canvas.on('selection:cleared', this.clearSelectionEvent);
    this.canvas.on('selection:updated', this.selectShapeEvent);

    // Bind rigth click to function manually with javascript
    const imageOverlay = document.querySelector('#insideWrapper');
    imageOverlay.addEventListener('contextmenu', this.rightClick, false);
    // Bind mouse scroll up/down to function manually with javascript
    imageOverlay.addEventListener('wheel', this.wheel, false);
    // Bind mouse double click to function manually with javascript
    imageOverlay.addEventListener('dblclick', this.goToBeam, false);

    this.setImageRatio();

    // Resize the video with its column, and with the window height
    this.resizeObserver = new ResizeObserver(this.onResize);
    this.resizeObserver.observe(document.querySelector('#outsideWrapper'));
    window.addEventListener('resize', this.onResize);
    document.addEventListener('keydown', this.keyDown, false);
    document.addEventListener('keyup', this.keyUp, false);
    // A key released outside the window never sends keyup
    window.addEventListener('blur', this.keyUp, false);

    window.initJSMpeg = this.initJSMpeg;
    this.initJSMpeg();
    // Back on the page nothing drawn has changed, but the new video canvas and
    // the wrapper still need their size (drawCanvas)
    this.scheduleRender();
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  UNSAFE_componentWillReceiveProps(nextProps) {
    const { width, cinema } = this.props;
    if (
      nextProps.width !== width ||
      nextProps.cinema !== cinema ||
      (nextProps.autoScale && this.props.imageRatio !== nextProps.imageRatio)
    ) {
      // The new camera's frame size, not the one being left
      this.setImageRatio(nextProps);
    }

    this.drawGridPlugin.setScale(nextProps.imageRatio);
  }

  componentDidUpdate(prevProps) {
    // Initialize JSMpeg for decoding the MPEG1 stream. Re-init only on a real
    // change: when the format *becomes* MPEG1, or when the stream address
    // changes (switching camera). Testing `prevProps.videoFormat !== 'MPEG1'`
    // alone fires on every update while the format is anything else, which
    // re-inits on each render once it flips. The hash is part of the address
    // (see initJSMpeg), so it has to be compared too.
    if (
      (this.props.videoFormat === 'MPEG1' &&
        prevProps.videoFormat !== 'MPEG1') ||
      prevProps.videoURL !== this.props.videoURL ||
      prevProps.videoHash !== this.props.videoHash
    ) {
      this.initJSMpeg();
    }

    const { drawGrid, clickCentring, measureDistance } = this.props;
    this.canvas.defaultCursor =
      drawGrid || clickCentring || measureDistance ? 'crosshair' : 'default';

    if (this.drawInputsChanged(prevProps)) {
      this.scheduleRender();
    }

    // A point that appears during a manual (click) centring is the centred
    // one: it gets the menu. Unattended centrings never set clickCentring.
    // The clicks left are not used: the server's count is not reset when a
    // centring is started from the queue, and goes negative.
    const { points } = this.props;
    const ids = Object.keys(points);
    const centred = clickCentring && ids.find((id) => !this.pointIds.has(id));
    this.pointIds = new Set(ids);
    if (centred) {
      this.setState({ menuPointId: centred });
    }
    // Saved by the server (AUTO_MOUNT accepts it): the centring is over. Left
    // in click centring, a task added on the point would accept it again,
    // which adds a second point
    if (clickCentring && points[this.state.menuPointId]?.state === 'SAVED') {
      this.props.sampleViewActions.stopClickCentring();
    }
  }

  componentWillUnmount() {
    if (this.renderFrame !== null) {
      cancelAnimationFrame(this.renderFrame);
      this.renderFrame = null;
    }
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.onResize);

    if (this.canvas) {
      this.canvas.dispose();
    }

    this.destroyPlayer();

    this.canvas.off('mouse:down', this.leftClick);
    this.canvas.off('mouse:move', this.onMouseMove);
    this.canvas.off('mouse:up', this.onMouseUp);
    this.canvas.off('selection:created', this.selectShapeEvent);
    this.canvas.off('selection:updated', this.selectShapeEvent);
    this.canvas.off('selection:cleared', this.clearSelectionEvent);

    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('keydown', this.keyDown);
    document.removeEventListener('keyup', this.keyUp);
    window.removeEventListener('blur', this.keyUp);

    const imageOverlay = document.querySelector('#insideWrapper');
    imageOverlay.removeEventListener('contextmenu', this.rightClick);
    imageOverlay.removeEventListener('wheel', this.wheel);
    imageOverlay.removeEventListener('dblclick', this.goToBeam);

    window.initJSMpeg = null;
  }

  // Shape updates come several times a frame while a mesh is rastered (and
  // any hardware object change re-renders the container): redraw the overlay
  // only when something it draws changed, at most once per frame.
  drawInputsChanged(prevProps) {
    return (
      omegaValue(prevProps) !== omegaValue(this.props) ||
      Object.keys(this.props).some(
        (key) =>
          !NOT_DRAWN_PROPS.has(key) && prevProps[key] !== this.props[key],
      )
    );
  }

  scheduleRender(motion = false) {
    if (this.renderFrame === null) {
      this.renderFrame = requestAnimationFrame((frameTime) => {
        this.renderFrame = null;
        // A motion frame is drawn at about the video rate, not the display's:
        // each one rebuilds the overlay on the thread that decodes the video
        if (motion && frameTime - this.lastDrawn < MOTION_FRAME_MS) {
          this.scheduleRender(true);
          return;
        }
        this.lastDrawn = frameTime;
        this.renderSampleView();
        // Still sliding between position samples: draw the next frame too
        if (moving()) {
          this.scheduleRender(true);
        }
      });
    }
  }

  onMouseMove(options) {
    if (this.props.clickCentring && this.props.clickCentringClicksLeft > 0) {
      if (
        this.centringVerticalLine !== undefined ||
        this.centringHorizontalLine !== undefined
      ) {
        this.canvas.remove(this.centringVerticalLine);
        this.canvas.remove(this.centringHorizontalLine);
      }

      this.centringVerticalLine = makeCentringVerticalLine(
        (options.e.layerX + 1.5) / this.props.imageRatio,
        (options.e.layerY + 1) / this.props.imageRatio,
        this.props.imageRatio,
        this.canvas.height,
      );

      this.centringHorizontalLine = makeCentringHorizontalLine(
        (options.e.layerX + 1.5) / this.props.imageRatio,
        (options.e.layerY + 1) / this.props.imageRatio,
        this.props.imageRatio,
        this.canvas.width,
      );

      this.canvas.add(this.centringVerticalLine);
      this.canvas.add(this.centringHorizontalLine);
    }

    if (options.e.buttons > 0 && this.drawGridPlugin.drawing) {
      this.drawGridPlugin.update(
        this.canvas,
        options.e.layerX,
        options.e.layerY,
      );
    }

    this.drawGridPlugin.onCellMouseOver(options, this.canvas);
  }

  onMouseUp(e) {
    this.drawGridPlugin.endDrawing();
  }

  // Fit the frame in its column and in the window height left above the chat
  // and log row, whatever the camera's aspect (the OAV is wider than the robot
  // camera): a tall frame is narrowed and centred rather than pushing the
  // panels below it out of the window.
  setImageRatio(props = this.props) {
    if (props.autoScale) {
      const wrapper = document.querySelector('#outsideWrapper');
      const { clientWidth } = wrapper;
      const maxHeight =
        window.innerHeight -
        wrapper.getBoundingClientRect().top -
        BELOW_VIDEO_PX;
      const fitWidth =
        props.height > 0 && maxHeight > MIN_VIDEO_HEIGHT_PX
          ? Math.min(clientWidth, (maxHeight * props.width) / props.height)
          : clientWidth;
      props.sampleViewActions.setImageRatio(Math.floor(fitWidth));
    }
  }

  setVCellSpacing(e) {
    let value = Number.parseFloat(e.target.value);
    if (Number.isNaN(value)) {
      value = '';
    }

    const gridData = this.selectedGrid();

    if (gridData) {
      const gd = this.drawGridPlugin.setCellSpace(
        gridData,
        true,
        gridData.cellHSpace,
        value,
      );
      this.props.sampleViewActions.updateShapes([gd]);
    } else if (this.props.drawGrid) {
      this.drawGridPlugin.setCurrentCellSpace(
        null,
        value,
        this.props.imageRatio,
      );
      this.drawGridPlugin.repaint(this.canvas);
    }
  }

  setHCellSpacing(e) {
    let value = Number.parseFloat(e.target.value);
    if (Number.isNaN(value)) {
      value = '';
    }

    const gridData = this.selectedGrid();

    if (gridData) {
      const gd = this.drawGridPlugin.setCellSpace(
        gridData,
        true,
        value,
        gridData.cellVSpace,
      );
      this.props.sampleViewActions.updateShapes([gd]);
    } else if (this.props.drawGrid) {
      this.drawGridPlugin.setCurrentCellSpace(
        value,
        null,
        this.props.imageRatio,
      );
      this.drawGridPlugin.repaint(this.canvas);
    }
  }

  setGridOverlayOpacity(e) {
    let value = Number.parseFloat(e.target.value);

    if (Number.isNaN(value)) {
      value = '1';
    }

    this.drawGridPlugin.setGridOverlay(value);
    this.props.sampleViewActions.setOverlay(value);
    this.drawGridPlugin.repaint(this.canvas);
    this.renderSampleView();
  }

  getGridOverlayOpacity() {
    let overlay = 1;
    if (this.selectedGrid() !== null) {
      const gridData = this.selectedGrid();
      if (gridData) {
        overlay = gridData.overlayLevel;
      }
    } else if (this.selectedGrid() === null && this.props.drawGrid) {
      overlay = 1;
    }

    return overlay;
  }

  selectedGrid() {
    let grid = null;

    if (this.props.selectedGrids.length > 0) {
      grid = this.props.selectedGrids[0];
    }

    return grid;
  }

  keyDown(event) {
    if (!this._keyPressed) {
      this._keyPressed = event.key;

      if (
        this._keyPressed === 'Delete' &&
        document.activeElement.tagName === 'BODY'
      ) {
        this.removeShapes();
      }

      if (this._keyPressed === 'Escape' && this.pointMenuRef.current) {
        // First closes a point's menu
        this.setState({ menuPointId: null });
        this.props.sampleViewActions.showContextMenu(false);
      } else if (this._keyPressed === 'Escape') {
        if (this.props.clickCentring) {
          this.props.sampleViewActions.abortCentring();
        }

        if (this.props.drawGrid) {
          this.props.sampleViewActions.toggleDrawGrid();
        }
      }
    }
  }

  removeShapes() {
    if (this.props.clickCentring) {
      this.props.sampleViewActions.abortCentring();
    }

    this.props.selectedShapes.forEach((shapeID) => {
      this.props.sampleViewActions.deleteShape(shapeID);
    });
  }

  keyUp() {
    this._keyPressed = null;
  }

  goToBeam(e) {
    const {
      sampleViewActions,
      imageRatio,
      centringEnabled,
      clickCentring,
      measureDistance,
      drawGrid,
    } = this.props;
    const { moveToBeam } = sampleViewActions;

    // Beam geometry is only valid on the OAV/centring camera, and a
    // double-click must not disturb a click-centring, distance-measuring or
    // grid-drawing sequence that is already in progress.
    if (!centringEnabled || clickCentring || measureDistance || drawGrid) {
      return;
    }

    // Only move to beam if the click was done directly on the canvas.
    if (e.target.tagName === 'CANVAS') {
      moveToBeam(e.layerX / imageRatio, e.layerY / imageRatio);
    }
  }

  drawCanvas(imageRatio, sourceScale) {
    // Getting the size of screen
    const { width, height } = this.props;
    const w = (width * imageRatio) / sourceScale;
    const h = (height * imageRatio) / sourceScale;
    // Set the size of the original html Canvas
    // Resizing a canvas reallocates and blanks it: only when the size changed
    if (this.canvas.getWidth() !== w || this.canvas.getHeight() !== h) {
      const canvasWindow = document.querySelector('#canvas');
      canvasWindow.width = w;
      canvasWindow.height = h;
      this.canvas.setDimensions({ width: w, height: h });
    }
    this.canvas.clear();

    // Set size of the Image from
    document.querySelector('#sample-img').style.height = `${h}px`;
    document.querySelector('#sample-img').style.width = `${w}px`;
    document.querySelector('#insideWrapper').style.height = `${h}px`;
    document.querySelector('#insideWrapper').style.width = `${w}px`;
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  rightClick(e) {
    e.preventDefault();
    this.setState({ menuPointId: null }); // one menu at a time

    const { showContextMenu } = this.props.sampleViewActions;

    const group = this.canvas.getActiveObject();
    const clickPoint = new fabric.Point(e.offsetX, e.offsetY);
    let ctxMenuObj;
    let objectFound = false;
    // Existing selection clicked
    if (
      group &&
      group.type === 'activeSelection' &&
      group.containsPoint(clickPoint)
    ) {
      const shapes = group.getObjects();
      // this.canvas.discardActiveObject();

      group.getObjects().forEach((obj) => {
        if (
          (!objectFound &&
            obj.containsPoint(clickPoint, null, true) &&
            obj.selectable) ||
          obj.active
        ) {
          objectFound = true;
        }
      });

      if (objectFound) {
        const threeDpointList = shapes
          .filter((shape) => this.props.points[shape.id] !== undefined)
          .map((shape) => shape.id);

        const twoDPointList = shapes
          .filter((shape) => this.props.twoDPoints[shape.id] !== undefined)
          .map((shape) => shape.id);

        const gridList = shapes
          .filter((shape) => this.props.grids[shape.id] !== undefined)
          .map((shape) => shape.id);

        const lineList = shapes
          .filter((shape) => this.props.lines[shape.id] !== undefined)
          .map((shape) => shape.id);

        if (threeDpointList.length === 2) {
          ctxMenuObj = { type: 'HELICAL', id: this.props.selectedShapes };
        } else if (
          threeDpointList.length === 1 &&
          this.props.points[threeDpointList[0]].state === 'SAVED'
        ) {
          ctxMenuObj = { type: 'SAVED', id: threeDpointList[0] };
        } else if (
          twoDPointList.length === 1 &&
          this.props.twoDPoints[twoDPointList[0]].state === 'SAVED'
        ) {
          ctxMenuObj = { type: 'SAVED', id: twoDPointList[0] };
        } else if (
          threeDpointList.length === 1 &&
          this.props.points[threeDpointList[0]].state === 'TMP'
        ) {
          ctxMenuObj = { type: 'TMP', id: threeDpointList[0] };
        } else if (threeDpointList.length > 2) {
          ctxMenuObj = { type: 'GROUP', id: threeDpointList };
        } else if (gridList.length === 1) {
          const gridData = this.drawGridPlugin.setPixelsPerMM(
            this.props.pixelsPerMm,
            this.props.grids[gridList[0]],
          );
          const cellCenter = this.drawGridPlugin.getClickedCell(
            gridData,
            group.getObjects()[0],
            e,
          );
          ctxMenuObj = {
            type: 'GridGroupSaved',
            gridData,
            id: gridData.id,
            cellCenter,
          };
        } else if (lineList.length > 0) {
          ctxMenuObj = { type: 'LINE', id: lineList };
        }
      }
    } else {
      // Individual object clicked
      this.canvas.forEachObject((obj) => {
        if (
          !objectFound &&
          obj.containsPoint(clickPoint) &&
          obj.selectable &&
          (obj.type === 'SAVED' || obj.type === 'TMP')
        ) {
          objectFound = true;
          this.selectShape([obj], e.ctrlKey);
          ctxMenuObj = obj;
        }
      });
      if (!objectFound) {
        this.canvas.forEachObject((obj) => {
          if (!objectFound && obj.containsPoint(clickPoint) && obj.selectable) {
            objectFound = true;

            this.selectShape([obj], e.ctrlKey);

            if (obj.type === 'GridGroup') {
              let gridData = this.props.grids[obj.id];
              if (gridData) {
                const cellCenter = this.drawGridPlugin.getClickedCell(
                  gridData,
                  obj,
                  e,
                );
                ctxMenuObj = {
                  type: 'GridGroupSaved',
                  gridData,
                  id: gridData.id,
                  cellCenter,
                };
              } else {
                gridData = this.drawGridPlugin.currentGridData();
                gridData = this.drawGridPlugin.saveGrid(gridData);
                ctxMenuObj = { type: 'GridGroup', gridData, id: obj.id };
              }
            } else {
              ctxMenuObj = obj;
            }
          }
        });
      }
    }

    if (!objectFound) {
      this.canvas.discardActiveObject();
    }

    const { imageRatio } = this.props;
    showContextMenu(
      true,
      ctxMenuObj,
      e.pageX,
      e.pageY,
      e.offsetX / imageRatio,
      e.offsetY / imageRatio,
    );
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  leftClick(option) {
    this.canvas.selection = true; // Enable group selection
    // A click on the video closes a point's right-click menu, and a click on
    // another shape the centring menu: one menu at a time
    if (this.props.contextMenuVisible) {
      this.props.sampleViewActions.showContextMenu(false);
    }
    if (option.target?.id !== this.state.menuPointId) {
      this.setState({ menuPointId: null });
    }
    let objectFound = false;
    this.drawGridPlugin.clearMouseOverGridLabel(this.canvas);

    const {
      sampleViewActions,
      clickCentring,
      measureDistance,
      imageRatio,
      drawGrid,
    } = this.props;

    if (clickCentring && this.props.centringEnabled) {
      this.canvas.selection = false; // Disable group selection
      sampleViewActions.recordCentringClick(
        option.e.layerX / imageRatio,
        option.e.layerY / imageRatio,
      );
    } else if (measureDistance) {
      this.canvas.selection = false; // Disable group selection
      sampleViewActions.addDistancePoint(
        option.e.layerX / imageRatio,
        option.e.layerY / imageRatio,
      );
    } else if (drawGrid) {
      this.canvas.selection = false; // Disable group selection
      this.drawGridPlugin.startDrawing(option, this.canvas, imageRatio);
    } else if (option.target && !(option.e.shiftKey || option.e.ctrlKey)) {
      if (option.target.type === 'activeSelection') {
        const group = this.canvas.getActiveObject();
        const clickPoint = new fabric.Point(option.e.offsetX, option.e.offsetY);

        group.getObjects().forEach((obj) => {
          if (!objectFound && obj.containsPoint(clickPoint) && obj.selectable) {
            objectFound = obj;
          }
        });
      } else {
        objectFound = option.target;
      }

      const shapeData = this.drawGridPlugin.setPixelsPerMM(
        this.props.pixelsPerMm,
        this.props.shapes[objectFound.id],
      );

      const [cellIdxX, cellIdxY] = this.drawGridPlugin.getClickedCellIndex(
        shapeData,
        option.target,
        option.pointer,
      );

      const imgNum = this.drawGridPlugin.countCells(
        shapeData.cellCountFun,
        cellIdxY,
        cellIdxX,
        shapeData.numRows,
        shapeData.numCols,
      );

      const { resultDataPath } = shapeData;
      if (resultDataPath !== undefined) {
        this.props.displayImage(`${resultDataPath}&img_num=${imgNum}`);
      }
    }
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  wheel(e) {
    e.preventDefault();
    e.stopPropagation();
    const { hardwareObjects, uiproperties, setAttribute } = this.props;
    const { components } = uiproperties.sample_view;
    const keyPressed = this._keyPressed;

    const omegaProps = components.find((c) => c.role === 'omega');
    const focusProps = components.find((c) => c.role === 'focus');
    const zoomProps = components.find((c) => c.role === 'zoom');

    // Fall back to the uiproperties entry when the hardware object has not
    // reached redux yet, then to an empty object when the motor is not declared
    // at all. Every branch below is gated on `state === READY`, so an undefined
    // state simply skips it -- this handler now runs on every plain scroll, not
    // just with a modifier key, so it must not throw on an incomplete config.
    const omega = hardwareObjects[omegaProps?.attribute] ?? omegaProps ?? {};
    const focus = hardwareObjects[focusProps?.attribute] ?? focusProps ?? {};
    const zoom = hardwareObjects[zoomProps?.attribute] ?? zoomProps ?? {};

    // The PX1 Smargon axes report the Tango state: STANDBY is ready
    const omegaReady = [HW_STATE.READY, 'STANDBY'].includes(omega.state);

    if (
      !keyPressed &&
      this.props.centringEnabled &&
      !this.props.clickCentring &&
      omegaReady
    ) {
      // Plain scroll on the OAV camera (outside 3-click centring): spin the
      // sample.
      if (e.deltaY > 0) {
        // scroll down -> counter-clockwise -> decrease omega
        setAttribute(omegaProps.attribute, omega.value - WHEEL_ROTATE_CCW_DEG);
      } else if (e.deltaY < 0) {
        // scroll up -> clockwise -> increase omega
        setAttribute(omegaProps.attribute, omega.value + WHEEL_ROTATE_CW_DEG);
      }
    } else if (keyPressed === 'r' && omegaReady) {
      if (e.deltaY > 0) {
        setAttribute(omegaProps.attribute, omega.value + omegaProps.step);
      } else if (e.deltaY < 0) {
        setAttribute(omegaProps.attribute, omega.value - omegaProps.step);
      }
    } else if (keyPressed === 'f' && focus.state === HW_STATE.READY) {
      if (e.deltaY > 0) {
        setAttribute(focusProps.attribute, focus.value + focusProps.step);
      } else if (e.deltaY < 0) {
        setAttribute(focusProps.attribute, focus.value - focusProps.step);
      }
    } else if (keyPressed === 'z' && zoom.state === HW_STATE.READY) {
      const index = zoom.commands.indexOf(zoom.value);
      if (e.deltaY > 0 && index < zoom.commands.length - 1) {
        setAttribute(zoomProps.attribute, zoom.commands[index + 1]);
      } else if (e.deltaY < 0 && index > 0) {
        setAttribute(zoomProps.attribute, zoom.commands[index - 1]);
      }
    }
  }

  configureGrid() {
    const cellSizeX = this.props.beamSize.x * 1000;
    const cellSizeY = this.props.beamSize.y * 1000;
    this.drawGridPlugin.setScale(this.props.imageRatio);
    this.drawGridPlugin.setPixelsPerMM(this.props.pixelsPerMm);
    this.drawGridPlugin.setCellSize(cellSizeX, cellSizeY);
    this.drawGridPlugin.setCellCounting(this.props.cellCounting);

    if (!this.props.drawGrid) {
      this.drawGridPlugin.reset();
    }
  }

  updateGridResults() {
    const gd = this.selectedGrid();

    if (gd) {
      this.drawGridPlugin.setGridResult(gd.result);
    }
  }

  selectShape(shapes, include) {
    const updatedShapes = [];
    // Single selection if shapes are NOT to be included,
    // i.e. CTRL key not pressed
    if (!include) {
      this.clearSelection();
    }

    shapes.forEach((s) => {
      const shapeData = this.props.shapes[s.id];
      const shape = s;

      if (shapeData && include) {
        shape.active = !shapeData.selected;
        shapeData.selected = !shapeData.selected;
        updatedShapes.push(shapeData);
      } else if (shapeData && !shapeData.selected) {
        shape.active = true;
        shapeData.selected = true;
        updatedShapes.push(shapeData);
      }
    });

    if (updatedShapes.length > 0) {
      this.props.sampleViewActions.updateShapes(updatedShapes);
    }
  }

  deSelectShape(shapes, include) {
    const updatedShapes = [];

    shapes.forEach((s) => {
      const shapeData = this.props.shapes[s.id];
      const shape = s;

      if (shapeData && shapeData.selected && !include) {
        shape.active = false;
        shapeData.selected = false;
        updatedShapes.push(shapeData);
      }
    });

    if (updatedShapes.length > 0) {
      this.props.sampleViewActions.updateShapes(updatedShapes);
    }
  }

  selectShapeEvent(options) {
    if (
      !this.props.drawGrid &&
      !this.props.clickCentring &&
      !this.props.measureDistance &&
      !this.props.contextMenuVisible &&
      options.e !== undefined
    ) {
      if (options.selected.length > 0) {
        this.selectShape(options.selected, options.e.ctrlKey);
      } else if (options.deselected.length > 0) {
        this.deSelectShape(options.deselected);
      }
    }
  }

  clearSelection() {
    const updatedShapes = [];

    // Single selection if shapes are NOT to be included i.e control key is
    // NOT pressed
    Object.values(this.props.shapes).forEach((s) => {
      if (s.selected) {
        const shapeData = this.props.shapes[s.id];
        if (shapeData) {
          shapeData.selected = false;
          updatedShapes.push(shapeData);
        }
      }
    });

    if (updatedShapes.length > 0) {
      this.props.sampleViewActions.updateShapes(updatedShapes);
    }
  }

  clearSelectionEvent(options) {
    // Single selection if control key is NOT pressed
    if (options.e !== undefined && !options.e.ctrlKey) {
      this.clearSelection();
    } else if (options.e !== undefined) {
      this.deSelectShape(options.deselected);
    }
  }

  saveGrid() {
    const gd = this.drawGridPlugin.saveGrid(
      this.drawGridPlugin.currentGridData(),
    );
    this.props.sampleViewActions.addShape({ t: 'G', ...gd });
    this.drawGridPlugin.reset();
    // Saved: leave grid drawing, as the context menu's Save Grid does
    if (this.props.drawGrid) {
      this.props.sampleViewActions.toggleDrawGrid();
    }
  }

  toggleGridVisibility(id) {
    const grid = this.props.grids[id];

    if (grid.state === 'HIDDEN') {
      grid.state = 'SAVED';
      grid.user_state = 'SAVED';
    } else {
      grid.state = 'HIDDEN';
      grid.user_state = 'HIDDEN';
    }

    this.props.sampleViewActions.updateShapes([grid]);
  }

  centringMessage() {
    let result = null;

    if (this.props.videoMessageOverlay.show) {
      result = (
        <div
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{
            __html: this.props.videoMessageOverlay.msg,
          }}
          key={this.props.clickCentringClicksLeft}
          id="video-message-overlay"
        />
      );
    }

    return result;
  }

  selectedCameraLabel() {
    const cam = this.props.cameras.find(
      (c) => c.name === this.props.selectedCamera,
    );
    return cam ? cam.label : 'Camera';
  }

  createVideoPlayerContainer(format) {
    let source = '/mxcube/api/v0.1/sampleview/camera/subscribe';

    if (this.props.videoURL !== '') {
      // argussight streams carry the stream name in the URL, so no separate
      // hash is appended (videoHash empty). The legacy path appends the hash.
      source = this.props.videoHash
        ? `${this.props.videoURL}/${this.props.videoHash}`
        : this.props.videoURL;
    }

    let result = (
      <img id="sample-img" className="img" src={source} alt="SampleView" />
    );

    if (format === 'MPEG1') {
      // Only the holder is React's: initJSMpeg puts a new <canvas
      // id="sample-img"> in it for every player (see there). `display:
      // contents` keeps the canvas laid out as a direct child of insideWrapper.
      result = <div id="sample-img-holder" style={{ display: 'contents' }} />;
    }

    return result;
  }

  // A hidden tab closes the video rather than pausing it. jsmpeg's own
  // pauseWhenHidden stops decoding but not the socket: the stream piled up
  // and, back on the tab, was decoded one frame per animation frame, so the
  // video lagged behind for good. A new player starts from the live edge.
  // (jsmpeg's own listener was also never removed by destroy().)
  onVisibilityChange() {
    if (document.hidden) {
      this.destroyPlayer();
    } else {
      this.initJSMpeg();
      // The new video canvas gets its size from drawCanvas
      this.renderSampleView();
    }
  }

  destroyPlayer() {
    if (this.player) {
      try {
        this.player.destroy();
      } catch {
        // Player.destroy() throws before reaching the renderer when its socket
        // was never opened (destroyed before the first animation frame). Free
        // the WebGL context anyway: browsers allow only a few at a time.
        try {
          this.player.renderer?.destroy();
        } catch {
          // already torn down: nothing left to free
        }
      }
      this.player = null;
    }
  }

  initJSMpeg() {
    if (this.props.videoFormat === 'MPEG1') {
      const holder = document.querySelector('#sample-img-holder');
      const style = document.querySelector('#sample-img')?.style.cssText || '';

      let source =
        this.props.videoURL || `http://${document.location.hostname}:4042/`;

      if (this.props.videoHash) {
        source = `${source}/${this.props.videoHash}`;
      }

      // A root-relative ARGUSSIGHT_PROXY_URL ("/argus") is resolved against the
      // page, so the stream always uses the host, port and TLS scheme the page
      // itself was served on. Writing it absolutely in server.yaml means the
      // port has to be kept in step with nginx by hand, and when nginx does not
      // publish :443 -- a container usually does not -- the browser dials a port
      // nothing serves and the canvas stays black. `host` carries the port,
      // `origin` would carry the wrong scheme (https, not wss).
      if (source.startsWith('/')) {
        const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        source = `${scheme}//${window.location.host}${source}`;
      }

      // destroy(), never stop(): stop() only pauses playback. It leaves the
      // WSSource's socket open and `shouldAttemptReconnect` armed, so the old
      // player goes on reconnecting every `reconnectInterval` (5s) forever,
      // unreachable. Only destroy() closes the socket and disarms the retry.
      this.destroyPlayer();

      if (holder) {
        const canvas = newVideoCanvas(holder, style);
        this.player = new JSMpeg.Player(source, {
          canvas,
          decodeFirstFrame: false,
          pauseWhenHidden: false,
          preserveDrawingBuffer: false,
          protocols: [],
          onVideoDecode: this.onVideoDecode,
        });
        this.player.play();
        canvas.src = source;
      }
    }
  }

  // A camera other than the OAV is fitted to its real frame aspect (its size
  // need not be in server.yaml)
  onVideoDecode(decoder) {
    const { width, height, centringEnabled } = this.props;
    if (
      !centringEnabled &&
      decoder.width > 0 &&
      (decoder.width !== width || decoder.height !== height)
    ) {
      this.props.sampleViewActions.setCameraFrameSize(
        decoder.width,
        decoder.height,
      );
    }
  }

  preventAction(e) {
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
  }

  /* The fabric group of a grid. Rebuilt when anything but its position
     changed; moved by the difference otherwise. A selected grid is always
     rebuilt: the active selection takes its objects over. */
  gridGroup(gridData) {
    const plugin = this.drawGridPlugin;
    const [x, y1, , y2] = gridData.screenCoord;
    const projected = gridData.pinned && gridData.screenCoord.length === 4;
    const scale = gridData.id === null ? 1 : plugin.scale;
    const left = x * scale;
    const top = (projected ? Math.min(y1, y2) : y1) * scale;

    // x1/y1 are the position in mm from the beam: they change with screenCoord
    const { screenCoord, x1: mmX, y1: mmY, ...rest } = gridData;
    const sig = JSON.stringify([
      rest,
      projected ? Math.round((y2 - y1) * scale) : null,
      plugin.scale,
      plugin.overlayLevel,
      plugin.gridResultFormat,
      plugin.drawing,
    ]);

    const cached = this.gridGroups.get(gridData.id);
    if (
      cached &&
      cached.sig === sig &&
      !this.props.selectedShapes.includes(gridData.id)
    ) {
      cached.group.set({
        left: cached.group.left + left - cached.left,
        top: cached.group.top + top - cached.top,
      });
      cached.group.setCoords();
      Object.assign(cached, { left, top });
      return cached.group;
    }

    const { shapeGroup } = plugin.shapeFromGridData(gridData, this.canvas);
    if (gridData.id !== null) {
      this.gridGroups.set(gridData.id, { sig, group: shapeGroup, left, top });
    }
    return shapeGroup;
  }

  renderSampleView() {
    const started = performance.now();
    const {
      imageRatio,
      beamPosition,
      beamShape,
      beamSize,
      clickCentring,
      distancePoints,
      pixelsPerMm,
      sourceScale,
    } = this.props;
    const points = shapesAt(this.props.points, started);
    const twoDPoints = shapesAt(this.props.twoDPoints, started);
    const lines = shapesAt(this.props.lines, started);
    const grids = shapesAt(this.props.grids, started);

    // Cleared, rebuilt and painted in this one task: fabric clears the pixels
    // at once but would only paint the added objects on the next animation
    // frame, so a frame in between (every frame while shapes slide) would be
    // shown without overlay
    this.canvas.renderOnAddRemove = false;
    this.drawCanvas(imageRatio, sourceScale);

    this.placePointMenu({ ...points, ...twoDPoints }, imageRatio);

    // Non-OAV cameras have no centring geometry: show the raw video only, with
    // an empty overlay canvas (already cleared/sized by drawCanvas).
    if (!this.props.centringEnabled) {
      this.canvas.renderOnAddRemove = true;
      this.canvas.renderAll();
      return;
    }

    this.canvas.add(
      ...makeImageOverlay(
        imageRatio,
        pixelsPerMm,
        beamPosition,
        beamShape,
        beamSize,
        clickCentring,
        distancePoints,
        this.canvas,
      ),
    );

    if (
      this.props.clickCentring === false ||
      this.props.clickCentringClicksLeft === 0
    ) {
      this.canvas.remove(this.centringHorizontalLine);
      this.canvas.remove(this.centringVerticalLine);
      this.centringHorizontalLine = undefined;
    }

    if (
      this.props.clickCentring === true &&
      this.centringHorizontalLine !== undefined
    ) {
      this.canvas.add(this.centringHorizontalLine);
      this.canvas.add(this.centringVerticalLine);
    }

    // The unattended collect line scans are drawn with its grids, below
    const scanLines = Object.values(lines).filter((line) => line.pinned);
    const otherLines = Object.fromEntries(
      Object.entries(lines).filter(([, line]) => !line.pinned),
    );
    const fabricSelectables = [...makeLines(otherLines, imageRatio)];

    // Grids already defined (drawn) and the unattended collect line scans,
    // the most faded first: the shapes at the current omega are drawn last,
    // on top (unattended collect layers). At the same fade a line goes under
    // its 1D grid, whose heatmap stays visible.
    [...Object.values(grids), ...scanLines]
      .sort(
        (a, b) =>
          (b.fade || 0) - (a.fade || 0) || (b.t === 'L') - (a.t === 'L'),
      )
      .forEach((gd) => {
        if (gd.t === 'L') {
          fabricSelectables.push(makeScanLine(gd, imageRatio));
          return;
        }
        let gridData = { ...gd };

        if (gridData.state !== 'HIDDEN') {
          this.drawGridPlugin.setScale(imageRatio);
          gridData = this.drawGridPlugin.setPixelsPerMM(pixelsPerMm, gridData);
          const shapeGroup = this.gridGroup(gridData);
          // While the queue runs (the unattended collect draws its grid and
          // heatmap) grids are shown but cannot be selected
          shapeGroup.set({
            selectable: !this.props.busy,
            evented: !this.props.busy,
          });
          fabricSelectables.push(shapeGroup);
        }
      });

    // Forget the groups of grids that are gone
    [...this.gridGroups.keys()]
      .filter((id) => !(id in grids))
      .forEach((id) => {
        this.gridGroups.delete(id);
      });

    // Grid beeing defined (being drawn)
    if (this.drawGridPlugin.shapeGroup) {
      fabricSelectables.push(this.drawGridPlugin.shapeGroup);
    }

    // Add points last so they are in front of grids
    fabricSelectables.push(
      ...makePoints(points, imageRatio),
      ...makeTwoDPoints(twoDPoints, imageRatio),
    );

    // The sample's axes at the live omega, bottom left, once the sample is
    // centred: a centred point, or the unattended collect's grid
    const omegaProps = this.props.uiproperties.sample_view.components.find(
      (c) => c.role === 'omega',
    );
    this.canvas.add(
      ...makeAxesTriad(
        this.props.hardwareObjects[omegaProps?.attribute]?.value,
        points,
        grids,
        60,
        this.canvas.getHeight() - 60,
      ),
    );

    this.canvas.add(...fabricSelectables);

    // Handle fabric selection logic, create an active group with currently
    // selected shapes, either selected through multiple selection or through
    // single item selection
    const aShapes = [];

    fabricSelectables.forEach((obj) => {
      const shape = obj;
      if (this.props.selectedShapes.includes(shape.id)) {
        aShapes.push(shape);
        shape.active = true;
      }
    });

    const sel = new fabric.ActiveSelection(aShapes, {
      canvas: this.canvas,
      hasRotatingPoint: false,
      lockMovementX: true,
      lockMovementY: true,
      lockScalingX: true,
      lockScalingY: true,
      lockRotation: true,
      hoverCursor: 'pointer',
    });

    this.canvas.setActiveObject(sel);
    this.canvas.renderOnAddRemove = true;
    this.canvas.renderAll();

    this.reportFrame(started);
  }

  // localStorage.overlayDebug = 1: once a second, the samples received, the
  // frames drawn, their cost and the interpolation delay
  reportFrame(started) {
    if (!window.localStorage?.getItem('overlayDebug')) {
      return;
    }
    const now = performance.now();
    const stats = this.frameStats || { since: now, frames: 0, ms: 0 };
    stats.frames += 1;
    stats.ms += now - started;
    if (now - stats.since >= 1000) {
      // eslint-disable-next-line no-console
      console.log(
        `[overlay] ${takeReceivedCount()} samples/s, ${stats.frames} frames, ` +
          `${(stats.ms / stats.frames).toFixed(1)} ms/frame, ` +
          `delay ${currentDelay().toFixed(0)} ms`,
      );
      this.frameStats = { since: now, frames: 0, ms: 0 };
    } else {
      this.frameStats = stats;
    }
  }

  // Halfway between a point and the right edge of the video: the right-click
  // items of a point, or Add characterisation / data collection and Go to
  // beam right after a manual centring
  pointMenu() {
    const {
      points,
      twoDPoints,
      imageRatio,
      drawGrid,
      measureDistance,
      contextMenuVisible,
      contextMenuShape,
      pointMenuItems,
      onPointMenu,
      sampleViewActions,
    } = this.props;
    const allPoints = { ...points, ...twoDPoints };

    let id;
    let items;
    // Right-click on a point: always here, as ContextMenu hides its dropdown
    // for points
    if (contextMenuVisible && allPoints[contextMenuShape?.id]) {
      ({ id } = contextMenuShape);
      items = pointMenuItems(contextMenuShape.type).map((item) => ({
        ...item,
        action: () => {
          item.action();
          sampleViewActions.showContextMenu(false);
        },
      }));
    } else if (
      !contextMenuVisible &&
      !drawGrid &&
      !measureDistance &&
      allPoints[this.state.menuPointId]
    ) {
      id = this.state.menuPointId;
      const choose = (action) => () => {
        this.setState({ menuPointId: null });
        onPointMenu(action, id);
      };
      items = [
        { text: 'Add characterisation', action: choose('characterisation') },
        { text: 'Add data collection', action: choose('datacollection') },
        { text: 'Go to beam', action: choose('beam') },
      ];
    } else {
      return null;
    }

    const [x, y] = allPoints[id].screenCoord;
    return (
      <div
        ref={this.pointMenuRef}
        className="pointMenu"
        data-id={id}
        style={{
          left: (x * imageRatio + (this.canvas.getWidth?.() ?? 0)) / 2,
          top: y * imageRatio,
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="title">{allPoints[id].name || id}</div>
        {items
          .filter((item) => item?.text)
          .map((item, i) =>
            item.text === 'divider' ? (
              <hr key={`divider-${i}`} /> // eslint-disable-line react/no-array-index-key
            ) : (
              <button
                key={item.text}
                type="button"
                onClick={() => item.action()}
              >
                {item.text}
              </button>
            ),
          )}
      </div>
    );
  }

  // The point menu follows its point as drawn (interpolated): centred
  // halfway between the point and the right edge of the video
  placePointMenu(points, imageRatio) {
    const menu = this.pointMenuRef.current;
    const point = menu && points[menu.dataset.id];
    if (point) {
      const [x, y] = point.screenCoord;
      menu.style.left = `${(x * imageRatio + this.canvas.getWidth()) / 2}px`;
      menu.style.top = `${y * imageRatio}px`;
    }
  }

  render() {
    this.configureGrid();
    this.updateGridResults();

    return (
      <div>
        <div className="outsideWrapper" id="outsideWrapper">
          <div className="insideWrapper" id="insideWrapper">
            <GridForm
              show={this.props.drawGrid}
              getGridOverlayOpacity={this.getGridOverlayOpacity}
              setGridOverlayOpacity={this.setGridOverlayOpacity}
              cellSpacing={this.props.cellSpacing}
              setHCellSpacing={this.setHCellSpacing}
              setVCellSpacing={this.setVCellSpacing}
              gridList={this.props.grids}
              currentGrid={this.drawGridPlugin.currentGridData()}
              removeGrid={this.props.sampleViewActions.deleteShape}
              saveGrid={this.saveGrid}
              toggleVisibility={this.toggleGridVisibility}
              rotateTo={this.props.sampleViewActions.rotateToShape}
              selectGrid={this.selectShape}
              selectedGrids={this.props.selectedGrids.map((grid) => grid.id)}
            />
            {this.createVideoPlayerContainer(this.props.videoFormat)}

            {this.props.cameras && this.props.cameras.length > 1 && (
              <div className="cameraSelector">
                <Dropdown
                  onSelect={(name) =>
                    this.props.sampleViewActions.selectCamera(name)
                  }
                  id="camera-selector"
                >
                  <Dropdown.Toggle size="sm" variant="outline-light">
                    {this.selectedCameraLabel()}
                  </Dropdown.Toggle>
                  <Dropdown.Menu>
                    {this.props.cameras.map((cam) => (
                      <Dropdown.Item
                        key={cam.name}
                        eventKey={cam.name}
                        active={cam.name === this.props.selectedCamera}
                      >
                        {cam.label}
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Menu>
                </Dropdown>
              </div>
            )}

            <SampleControls canvas={this.canvas} />
            <div>{this.centringMessage()}</div>

            <canvas id="canvas" className="coveringCanvas" />
            {/* fabric moves the canvas into its own wrapper div: React must
                never insert next to it, so the menu comes and goes inside a
                holder that is always there, after it. `display: contents`
                leaves the menu positioned on insideWrapper. */}
            <div className="pointMenuHolder" style={{ display: 'contents' }}>
              {this.pointMenu()}
            </div>
          </div>
        </div>
      </div>
    );
  }
}
